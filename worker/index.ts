import type { D1Database } from "@cloudflare/workers-types";
import { Hono } from "hono";
import { labApi } from "./lab.ts";
import { elicitIntake, explain, finalizeIntake } from "./llm.ts";
import { type ModelBinding, ModelError } from "./model.ts";
import { readJsonBody } from "./http_util.ts";
import { protectReads } from "./auth.ts";
import { persistenceEnabled } from "./mode.ts";
import { createLimiter, limitModelCalls } from "./ratelimit.ts";
import { getIntake, listIntakes, saveIntake } from "./db.ts";
import { assertIntakeRecord, makeReference } from "../shared/catalog.ts";
import type {
  ElicitIntakeRequest,
  ElicitIntakeResponse,
  FinalizeIntakeRequest,
  FinalizeIntakeResponse,
  HelpRequest,
  HelpResponse,
  IntakeBrief,
  IntakeRecord,
  SubmitIntakeRequest,
  SubmitIntakeResponse,
} from "../shared/types.ts";

export interface Bindings {
  MODEL: ModelBinding;
  MODEL_CALLS: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** Only needed to store intakes; the public demo has neither. */
  DB?: D1Database;
  ADMIN_TOKEN?: string;
}

const app = new Hono<{ Bindings: Bindings }>();

app.onError((err, c) => {
  // Never log the request: it can hold confidential facts.
  console.error("[error]", c.req.path, err.name);
  if (err instanceof ModelError && err.status === 429) {
    return c.json({
      error: err.budget
        ? "This demo has used its AI budget for the month. It resets on the 1st."
        : "The model is busy. Please try again in a minute.",
    }, 429);
  }
  return c.json({ error: "The request could not be completed. Please try again." }, 502);
});

// Stored records are readable only with ADMIN_TOKEN (fails closed when unset).
// Must be registered before the routes it protects.
protectReads(app, (c) => c.env.ADMIN_TOKEN);
limitModelCalls(
  app,
  ["/api/elicit-intake", "/api/finalize-intake", "/api/help"],
  createLimiter(),
  async (c) => (await c.env.MODEL_CALLS.limit({ key: "all" })).success,
);

/** The database, or null when the deployment has none bound. */
const database = (env: Bindings) => env.DB ?? null;

// The page, the lab page and their assets are static files (vite build → dist/).
app.route("/api/lab", labApi);

// ---------- Validation ----------

const PERSONAS = new Set(["client", "staff"]);
const MATTER_AREAS = new Set([
  "family",
  "criminal",
  "personal_injury",
  "employment",
  "immigration",
  "estate",
  "business",
  "real_estate",
  "landlord_tenant",
  "ip",
  "bankruptcy",
  "other",
]);

/** Coerce/validate an incoming brief. Returns the brief or an error string. */
function validateBrief(b: unknown): IntakeBrief | string {
  if (!b || typeof b !== "object") return "missing brief";
  const o = b as Record<string, unknown>;
  if (!PERSONAS.has(String(o.persona))) return "invalid brief.persona";
  if (!MATTER_AREAS.has(String(o.matter_area))) return "invalid brief.matter_area";
  return {
    persona: o.persona as IntakeBrief["persona"],
    matter_area: o.matter_area as IntakeBrief["matter_area"],
    narrative: String(o.narrative ?? ""),
    contact_name: String(o.contact_name ?? "").trim(),
  };
}

// ---------- API ----------

/**
 * POST /api/elicit-intake
 * Narrative + persona + area → AI proposes intake fields with alternatives.
 */
app.post("/api/elicit-intake", async (c) => {
  const body = await readJsonBody<ElicitIntakeRequest>(c);
  if (body === null) return c.json({ error: "invalid JSON body" }, 400);
  const briefOrErr = validateBrief(body?.brief);
  if (typeof briefOrErr === "string") return c.json({ error: briefOrErr }, 400);
  if (!briefOrErr.narrative.trim()) {
    return c.json({ error: "describe the matter first" }, 400);
  }

  console.log("[elicit-intake] persona=", briefOrErr.persona, "area=", briefOrErr.matter_area);

  const elicitation = await elicitIntake(c.env.MODEL, briefOrErr);
  const response: ElicitIntakeResponse = { elicitation };
  return c.json(response);
});

/**
 * POST /api/finalize-intake
 * Confirmed answers → structured intake (summary, conflict_parties, urgency, next_steps).
 */
app.post("/api/finalize-intake", async (c) => {
  const body = await readJsonBody<FinalizeIntakeRequest>(c);
  if (body === null) return c.json({ error: "invalid JSON body" }, 400);
  const briefOrErr = validateBrief(body?.brief);
  if (typeof briefOrErr === "string") return c.json({ error: briefOrErr }, 400);
  const answers = body?.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return c.json({ error: "answers must be an object" }, 400);
  }

  console.log("[finalize-intake] persona=", briefOrErr.persona, "area=", briefOrErr.matter_area);

  const result: FinalizeIntakeResponse = await finalizeIntake(
    c.env.MODEL,
    briefOrErr,
    answers as Record<string, string>,
  );
  console.log("[finalize-intake] parties=", result.conflict_parties.length, "urgency=", result.urgency.level);
  return c.json(result);
});

/**
 * POST /api/help
 * Plain-language help for an intake term/question. Persona-aware, never advice.
 */
app.post("/api/help", async (c) => {
  const body = await readJsonBody<HelpRequest>(c);
  if (body === null) return c.json({ error: "invalid JSON body" }, 400);
  if (!body?.question || typeof body.question !== "string" || !body.question.trim()) {
    return c.json({ error: "missing question" }, 400);
  }
  const brief = (body.brief && typeof body.brief === "object" ? body.brief : {}) as Partial<IntakeBrief>;
  const explanation = await explain(c.env.MODEL, brief, body.question.trim());
  const response: HelpResponse = { explanation };
  return c.json(response);
});

// ---------- API (persistence) ----------

/** Path-safe positive-integer id from a route param, or null. */
function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * POST /api/submit
 * Persist a reviewed IntakeRecord. Assigns a fresh reference when the client
 * omitted one, validates, then saves (honoring the discard-narrative opt-out).
 */
// The page shows a "public demo, nothing stored" banner when this says demo.
app.get("/api/mode", (c) => c.json({ demo: !persistenceEnabled(c.env.ADMIN_TOKEN) }));

app.post("/api/submit", async (c) => {
  const body = await readJsonBody<SubmitIntakeRequest>(c);
  if (body === null) return c.json({ error: "invalid JSON body" }, 400);
  const intake = body?.intake as IntakeRecord | undefined;
  if (!intake || typeof intake !== "object") {
    return c.json({ error: "missing intake" }, 400);
  }
  // Backend owns the non-deterministic seed; makeReference stays pure/testable.
  if (!intake.reference || !String(intake.reference).trim()) {
    intake.reference = makeReference(Date.now(), Math.random());
  }
  try {
    assertIntakeRecord(intake);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  if (!persistenceEnabled(c.env.ADMIN_TOKEN)) {
    // Public demo: validated, not stored (worker/mode.ts).
    const demo: SubmitIntakeResponse = { ok: true, demo: true, intake_id: 0, reference: `DEMO-${intake.reference}` };
    return c.json(demo);
  }
  const db = database(c.env);
  if (!db) return c.json({ error: "storage is not configured" }, 503);
  const { id, reference } = await saveIntake(db, intake);
  // Never log raw narrative or free-form text — only ids and the privacy flag.
  console.log("[submit] saved intake_id=", id, "discard_narrative=", intake.discard_narrative === true);
  const response: SubmitIntakeResponse = { ok: true, intake_id: id, reference };
  return c.json(response);
});

/** GET /api/intakes — firm list view (summaries, newest first). */
app.get("/api/intakes", async (c) => {
  const db = database(c.env);
  if (!db) return c.json({ error: "storage is not configured" }, 503);
  const intakes = await listIntakes(db);
  return c.json({ intakes });
});

/** GET /api/intakes/:id — full stored intake (404 if missing, 400 on bad id). */
app.get("/api/intakes/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const db = database(c.env);
  if (!db) return c.json({ error: "storage is not configured" }, 503);
  const intake = await getIntake(db, id);
  if (!intake) return c.json({ error: "not found" }, 404);
  return c.json({ intake });
});

export default app;
