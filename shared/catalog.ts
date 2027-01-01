// Catalog: fixed option lists + field metadata + pure helpers that steer the
// intake. The LLM schemas/prompts/repair land in later PRs (elicit + finalize);
// this file is the domain foundation and is fully offline-testable (type-only
// imports).

import type {
  ConflictParty,
  ConflictRole,
  FinalizeIntakeResponse,
  IntakeBrief,
  IntakeElicitation,
  IntakeField,
  IntakeFieldId,
  IntakeRecord,
  MatterArea,
  Persona,
  Urgency,
  UrgencyFlag,
} from "./types.ts";

export const PERSONA_OPTIONS: ReadonlyArray<{
  id: Persona;
  label: string;
  blurb: string;
}> = [
  {
    id: "client",
    label: "I need legal help",
    blurb: "You're describing your own situation. We'll keep it plain and explain any legal terms.",
  },
  {
    id: "staff",
    label: "I'm firm staff",
    blurb: "You're taking an intake for the firm. We'll move quickly and use standard terminology.",
  },
];

export const MATTER_AREAS: ReadonlyArray<{
  id: MatterArea;
  label: string;
  blurb: string;
}> = [
  { id: "family", label: "Family & divorce", blurb: "Divorce, custody, support, adoption." },
  { id: "criminal", label: "Criminal defense", blurb: "Charges, arrests, court dates." },
  { id: "personal_injury", label: "Personal injury", blurb: "Accidents, injuries, insurance claims." },
  { id: "employment", label: "Employment", blurb: "Firing, discrimination, wages, contracts." },
  { id: "immigration", label: "Immigration", blurb: "Visas, green cards, deportation, citizenship." },
  { id: "estate", label: "Wills & estate", blurb: "Wills, trusts, probate, inheritance." },
  { id: "business", label: "Business", blurb: "Contracts, formation, disputes." },
  { id: "real_estate", label: "Real estate", blurb: "Buying, selling, title, boundaries." },
  { id: "landlord_tenant", label: "Landlord / tenant", blurb: "Leases, evictions, deposits, repairs." },
  { id: "ip", label: "Intellectual property", blurb: "Trademarks, copyright, patents." },
  { id: "bankruptcy", label: "Bankruptcy & debt", blurb: "Debt relief, filings, creditors." },
  { id: "other", label: "Something else", blurb: "Not sure or none of the above." },
];

export const URGENCY_OPTIONS: ReadonlyArray<{
  id: Urgency;
  label: string;
  /** True for levels that should be flagged to an attorney promptly. */
  escalate: boolean;
}> = [
  { id: "emergency", label: "Emergency — today / this week", escalate: true },
  { id: "urgent", label: "Urgent — there's a deadline soon", escalate: true },
  { id: "soon", label: "Soon — within a month or so", escalate: false },
  { id: "routine", label: "No rush — planning ahead", escalate: false },
  { id: "unsure", label: "Not sure", escalate: false },
];

/** Default label/help/input_type per field — used by prompts and the UI. */
export const INTAKE_FIELD_META: Record<
  IntakeFieldId,
  { label: string; help: string; input_type: "text" | "textarea" }
> = {
  full_name: { label: "Your full name", help: "The name to open the file under.", input_type: "text" },
  contact_method: { label: "Best way to reach you", help: "Phone, email, or text.", input_type: "text" },
  contact_detail: { label: "Contact details", help: "The number or email address.", input_type: "text" },
  opposing_parties: {
    label: "Who is on the other side?",
    help: "The other people or companies involved — needed for a conflict check.",
    input_type: "textarea",
  },
  other_parties: {
    label: "Anyone else involved?",
    help: "Related people or entities (family, witnesses, insurers, co-owners).",
    input_type: "textarea",
  },
  jurisdiction: { label: "Where did this happen / where do you live?", help: "State, county, or country.", input_type: "text" },
  key_dates: {
    label: "Any important dates or deadlines?",
    help: "Court dates, incident date, notice dates — even approximate.",
    input_type: "textarea",
  },
  prior_representation: {
    label: "Have you worked with a lawyer on this?",
    help: "Current or prior representation on this matter.",
    input_type: "text",
  },
  documents: {
    label: "What documents do you have?",
    help: "Contracts, notices, police reports, correspondence, filings.",
    input_type: "textarea",
  },
  desired_outcome: { label: "What outcome are you hoping for?", help: "In your own words.", input_type: "textarea" },
  urgency: { label: "How time-sensitive is this?", help: null as unknown as string, input_type: "text" },
  budget: { label: "Any budget or fee expectations?", help: "Optional — helps us match the right option.", input_type: "text" },
  how_heard: { label: "How did you hear about us?", help: "Optional.", input_type: "text" },
  matter_detail: { label: "Anything else we should know?", help: "Details that don't fit above.", input_type: "textarea" },
};

/** Base fields elicited for every matter, in order. */
const BASE_FIELDS: IntakeFieldId[] = [
  "full_name",
  "contact_method",
  "contact_detail",
  "opposing_parties",
  "jurisdiction",
  "desired_outcome",
  "urgency",
  "matter_detail",
];

/** Area-specific fields inserted before `desired_outcome`. */
const AREA_EXTRA: Record<MatterArea, IntakeFieldId[]> = {
  family: ["other_parties", "key_dates", "prior_representation"],
  criminal: ["key_dates", "prior_representation", "documents"],
  personal_injury: ["key_dates", "other_parties", "documents"],
  employment: ["key_dates", "documents"],
  immigration: ["key_dates", "documents"],
  estate: ["other_parties", "documents"],
  business: ["other_parties", "documents"],
  real_estate: ["key_dates", "documents"],
  landlord_tenant: ["key_dates", "documents"],
  ip: ["documents", "key_dates"],
  bankruptcy: ["documents", "budget"],
  other: [],
};

/**
 * Which field ids to elicit for a matter area, de-duped and ordered. This is a
 * hint to the AI (and the UI fallback), not a hard cap — the model may adapt.
 */
export function fieldsForArea(area: MatterArea): IntakeFieldId[] {
  const extra = AREA_EXTRA[area] ?? [];
  const out: IntakeFieldId[] = [];
  const seen = new Set<IntakeFieldId>();
  const push = (id: IntakeFieldId) => {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  // base up to (not including) desired_outcome, then area extras, then the rest.
  const splitAt = BASE_FIELDS.indexOf("desired_outcome");
  BASE_FIELDS.slice(0, splitAt).forEach(push);
  extra.forEach(push);
  BASE_FIELDS.slice(splitAt).forEach(push);
  return out;
}

export function matterAreaLabel(area: MatterArea): string {
  return MATTER_AREAS.find((m) => m.id === area)?.label ?? "Legal matter";
}

export function isEscalatingUrgency(level: Urgency): boolean {
  return URGENCY_OPTIONS.find((u) => u.id === level)?.escalate ?? false;
}

export function defaultBrief(): IntakeBrief {
  return { persona: "client", matter_area: "other", narrative: "", contact_name: "" };
}

/**
 * A human-friendly intake reference. Pure: the caller supplies the seed (the
 * backend passes a timestamp + random suffix) so this stays deterministic and
 * testable. Shape: INT-YYMM-XXXX.
 */
export function formatReference(yy: number, mm: number, suffix: string): string {
  const m = String(mm).padStart(2, "0");
  const s = (suffix || "0000").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4).padEnd(4, "0");
  return `INT-${String(yy).padStart(2, "0")}${m}-${s}`;
}

/**
 * Derive a reference from a caller-supplied epoch-ms and random 0..1, then hand
 * off to `formatReference`. Pure: the backend passes `Date.now()`/`Math.random()`
 * at call time so `Date.now`/`Math.random` stay OUT of shared and this is
 * deterministic (hence testable). Uses UTC so the result is timezone-independent.
 */
export function makeReference(nowMs: number, rand: number): string {
  const d = new Date(nowMs);
  const yy = d.getUTCFullYear() % 100;
  const mm = d.getUTCMonth() + 1;
  const r = Math.min(Math.max(rand, 0), 0.999999);
  const suffix = Math.floor(r * 36 ** 4).toString(36).padStart(4, "0");
  return formatReference(yy, mm, suffix);
}

// ============================================================================
// Structured-LLM engine — elicit / finalize / help (adapted from
// playbook-from-doc). Every model call uses strict json_schema (every property
// also in `required`), then parse → repair → assert. Self-contained: no imports
// from the sibling val.
// ============================================================================

/** Normalize the narrative. The whole text goes to the model: nothing is cut. */
export function cleanNarrative(text: string): string {
  return (text ?? "").replace(/\r\n/g, "\n").trim();
}

/** Fields the user always confirms even if the model forgets, and which are required. */
const REQUIRED_INTAKE_FIELDS = new Set<IntakeFieldId>([
  "full_name",
  "contact_detail",
  "opposing_parties",
]);

const KNOWN_FIELD_IDS = new Set<IntakeFieldId>(
  Object.keys(INTAKE_FIELD_META) as IntakeFieldId[],
);

const URGENCY_LEVELS: Urgency[] = ["emergency", "urgent", "soon", "routine", "unsure"];
const CONFLICT_ROLES: ConflictRole[] = [
  "client",
  "opposing",
  "related",
  "witness",
  "entity",
  "other",
];

// ---------- Strict JSON-schema enum fragments ----------

const URGENCY_ENUM = { type: "string", enum: URGENCY_LEVELS } as const;
const CONFLICT_ROLE_ENUM = { type: "string", enum: CONFLICT_ROLES } as const;
const INPUT_TYPE_ENUM = { type: "string", enum: ["text", "textarea"] } as const;
const FIELD_ID_ENUM = {
  type: "string",
  enum: Object.keys(INTAKE_FIELD_META) as IntakeFieldId[],
} as const;

/** Shared shape for an urgency flag (level + reason + deadline note). */
const URGENCY_FLAG_OBJECT = {
  type: "object",
  additionalProperties: false,
  required: ["level", "reason", "deadline_note"],
  properties: {
    level: URGENCY_ENUM,
    reason: { type: "string" },
    deadline_note: { type: "string" },
  },
} as const;

// ---------- ELICIT schema ----------

export const ELICIT_INTAKE_SCHEMA = {
  name: "IntakeElicitation",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["intro", "detected_area", "empathy_note", "urgency_flag", "fields"],
    properties: {
      intro: { type: "string" },
      detected_area: { type: "string" },
      empathy_note: { type: "string" },
      urgency_flag: { anyOf: [URGENCY_FLAG_OBJECT, { type: "null" }] },
      fields: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "id",
            "label",
            "help",
            "suggestions",
            "recommended",
            "required",
            "input_type",
          ],
          properties: {
            id: FIELD_ID_ENUM,
            label: { type: "string" },
            help: { type: ["string", "null"] },
            suggestions: { type: "array", items: { type: "string" } },
            recommended: { type: "string" },
            required: { type: "boolean" },
            input_type: INPUT_TYPE_ENUM,
          },
        },
      },
    },
  },
} as const;

// ---------- FINALIZE schema ----------

export const FINALIZE_INTAKE_SCHEMA = {
  name: "FinalizeIntake",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "summary",
      "jurisdiction",
      "conflict_parties",
      "urgency",
      "next_steps",
      "contact_method",
      "contact_detail",
    ],
    properties: {
      summary: { type: "string" },
      jurisdiction: { type: "string" },
      conflict_parties: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "role"],
          properties: {
            name: { type: "string" },
            role: CONFLICT_ROLE_ENUM,
          },
        },
      },
      urgency: URGENCY_FLAG_OBJECT,
      next_steps: { type: "array", items: { type: "string" } },
      contact_method: { type: "string" },
      contact_detail: { type: "string" },
    },
  },
} as const;

// ---------- Prompts ----------

function personaToneBlock(persona: Persona): string {
  return persona === "client"
    ? `PERSONA = client (a person describing their own situation).
- Use plain language; define any legal term the first time you use it.
- Warm, reassuring, and human. A brief empathetic acknowledgement is welcome.
- Keep questions short and concrete. Never assume legal sophistication.`
    : `PERSONA = staff (firm personnel taking an intake).
- Be terse and efficient; use standard legal-intake terminology.
- No hand-holding, no empathy filler. empathy_note MUST be "".`;
}

export function buildElicitIntakePrompt(brief: IntakeBrief): string {
  const area = matterAreaLabel(brief.matter_area);
  const baseline = fieldsForArea(brief.matter_area);
  const baselineList = baseline
    .map((id) => `- ${id}: ${INTAKE_FIELD_META[id].label}`)
    .join("\n");

  return `You are a legal client-intake assistant. You gather INFORMATION only.
You DO NOT give legal advice, opinions on the merits, or predictions of outcome.
You emit ONE JSON object matching the IntakeElicitation schema. No prose, no chat.

# Matter
Practice area (user-selected): ${area}
${brief.contact_name ? `Name on file so far: ${brief.contact_name}` : "No name captured yet."}

# ${personaToneBlock(brief.persona)}

# Your job
Read the narrative below and propose the RIGHT questions to open this file.
Use this baseline set for a ${area} matter as your starting point, but ADAPT to
what the narrative actually says (drop irrelevant ones, keep the essentials):
${baselineList}

For EACH field you emit:
- id MUST be one of the known ids above (closed set).
- Give ≥2 realistic \`suggestions\` GROUNDED IN THE NARRATIVE (concrete options the
  user can tap), plus a \`recommended\` best guess (usually suggestions[0]).
- NEVER invent a phone number, email address, name, or date. For contact_detail,
  suggest only details written in the narrative; if there are none, use [] and "".
- Write a \`label\` and (for the client persona) a plain-language \`help\`.
- Set \`required\` true for full_name, contact details, and opposing_parties.

# Conflict check (LOAD-BEARING)
Emphasize capturing the NAMES of the opposing party and any other people/companies
involved — the firm runs a conflict check before it can act. Always include an
opposing_parties (and, when relevant, other_parties) field with name-oriented
suggestions.

# Urgency
If the narrative shows time pressure (arrest, court date, deadline, statute of
limitations, eviction, emergency), set \`urgency_flag\` = { level, reason,
deadline_note } using level from: emergency, urgent, soon, routine, unsure.
Otherwise set urgency_flag to null. Repeat deadlines in the person's own words
("this Friday"); never turn them into a calendar date.

# Output
Fill every required property. Use "" for empty strings, null for help when none.
Never give legal advice. JSON only.`;
}

export function buildFinalizeIntakePrompt(brief: IntakeBrief): string {
  const area = matterAreaLabel(brief.matter_area);
  return `You are a legal client-intake assistant finalizing a matter into a
structured record for the firm. You gather INFORMATION only — never give legal
advice. You emit ONE JSON object matching the FinalizeIntake schema. No chat.

# Matter
Practice area: ${area}
${brief.contact_name ? `Client name on file: ${brief.contact_name}` : "Client name: capture from the answers."}

# ${personaToneBlock(brief.persona)}

# From the confirmed answers, produce:
1. summary — a NEUTRAL, firm-facing paragraph describing the matter. No advice,
   no merits opinion. First sentence names the practice area.
2. jurisdiction — the relevant state/county/country from the answers ("" if unknown).
3. conflict_parties — EVERY named person or entity across the narrative and the
   answers, each { name, role } with role from: client, opposing, related,
   witness, entity, other. Include the CLIENT (the intake person) as role "client".
   This list is LOAD-BEARING for the firm's conflict check — be exhaustive, but
   DO NOT invent parties or facts that are not present in the input.
4. urgency — { level, reason, deadline_note }; level from emergency, urgent, soon,
   routine, unsure. emergency/urgent will be escalated to an attorney.
5. next_steps — 2–4 plain-language "what happens next" items appropriate to the
   ${brief.persona} persona (for a client: reassuring, concrete, no legalese).
6. contact_method + contact_detail — how and where to reach the client.

# Hard rules
- Do NOT invent parties, dates, jurisdictions, or facts not present in the input.
- Repeat deadlines in the person's own words; never turn them into a calendar date.
- No legal advice, no outcome predictions, no markdown. JSON only.`;
}

export function buildHelpPrompt(
  brief: Partial<IntakeBrief>,
  question: string,
): { system: string; user: string } {
  const persona = brief.persona === "staff" ? "staff" : "client";
  const tone = persona === "client"
    ? "Explain in plain language and define any legal term you use."
    : "Be concise and use standard legal terminology.";
  return {
    system:
      "You help someone completing a legal client-intake form understand a term " +
      "or question. You gather information only — you NEVER give legal advice, " +
      "opinions on the merits, or predictions about their case. " +
      `${tone} Answer in 2–4 short sentences. Plain text only — no markdown, no ` +
      "bullets. NEVER ask a question back. " +
      `Current intake context: ${JSON.stringify(brief)}.`,
    user: question,
  };
}

// ---------- Repair + assert ----------

function asStr(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v;
  if (v == null) return fallback;
  return String(v);
}

function clampUrgency(v: unknown): Urgency {
  return URGENCY_LEVELS.includes(v as Urgency) ? (v as Urgency) : "unsure";
}

function asConflictRole(v: unknown): ConflictRole {
  return CONFLICT_ROLES.includes(v as ConflictRole) ? (v as ConflictRole) : "other";
}

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};
const MONTH_NAMES = Object.keys(MONTHS).join("|");
const PHONE_SPAN = /\+?\(?\d[\d\s().\/\-\u2010-\u2015]{6,}\d/g;

/** Generic tap targets. They may be offered, but never preselected. */
const PLACEHOLDER_ANSWERS = new Set([
  "the other person's full name",
  "the company / business name",
  "not sure yet",
  "a witness",
  "a family member",
  "an insurance company",
  "no one else",
  "your full legal name",
  "john doe",
  "phone number",
  "incident date",
  "court or hearing date",
  "notice / deadline date",
  "none yet",
]);

export function isPlaceholderAnswer(value: string): boolean {
  return PLACEHOLDER_ANSWERS.has(value.trim().toLowerCase());
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

function phoneSpans(text: string): string[] {
  return text.match(PHONE_SPAN) ?? [];
}

function phonesMatch(left: string, right: string): boolean {
  const a = digitsOnly(left);
  const b = digitsOnly(right);
  if (a.length < 7 || b.length < 7) return false;
  if (a === b) return true;
  const na = a.length === 11 && a.startsWith("1") ? a.slice(1) : a;
  const nb = b.length === 11 && b.startsWith("1") ? b.slice(1) : b;
  return na === nb && na.length >= 7;
}

function emailsIn(text: string): string[] {
  return text.toLowerCase().split(/[\s<>(),;:]+/)
    .map((word) => word.replace(/^[.]+|[.]+$/g, ""))
    .filter((word) => word.includes("@") && word.includes("."));
}

type DateParts = { y?: number; m: number; d: number };

function yearOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return raw.length === 2 ? 2000 + n : n;
}

function extractDates(text: string): DateParts[] {
  const lower = text.toLowerCase();
  const out: DateParts[] = [];
  for (const m of lower.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    out.push({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) });
  }
  for (const m of lower.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})\b/g)) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      out.push({ y: yearOf(m[3]), m: month, d: day });
    }
  }
  const named = new RegExp(
    `\\b(${MONTH_NAMES})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`,
    "g",
  );
  for (const m of lower.matchAll(named)) {
    out.push({ m: MONTHS[m[1]!]!, d: Number(m[2]), y: yearOf(m[3]) });
  }
  const dayFirst = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES})(?:,?\\s+(\\d{4}))?\\b`,
    "g",
  );
  for (const m of lower.matchAll(dayFirst)) {
    out.push({ d: Number(m[1]), m: MONTHS[m[2]!]!, y: yearOf(m[3]) });
  }
  return out;
}

function datesMatch(needed: DateParts, source: DateParts[]): boolean {
  return source.some((got) => {
    if (got.m !== needed.m || got.d !== needed.d) return false;
    if (needed.y && got.y && needed.y !== got.y) return false;
    if (needed.y && !got.y) return true;
    return true;
  });
}

function nameTokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? [];
}

/** True when `name` appears as a contiguous whole-name token sequence in `source`. */
export function nameAppears(name: string, source: string): boolean {
  const needle = nameTokens(name);
  if (!needle.length) return false;
  const hay = nameTokens(source);
  for (let i = 0; i <= hay.length - needle.length; i++) {
    if (needle.every((token, j) => hay[i + j] === token)) return true;
  }
  return false;
}

export function isGroundedName(name: string, brief: IntakeBrief): boolean {
  const trimmed = name.trim();
  if (!trimmed || isPlaceholderAnswer(trimmed)) return false;
  if (brief.contact_name && nameKey(brief.contact_name) === nameKey(trimmed)) return true;
  return nameAppears(trimmed, `${brief.contact_name}\n${brief.narrative}`);
}

/**
 * True when every email, phone and calendar date in `value` is evidenced by the
 * same complete detail in `source`. Scattered digits are not a phone number, and
 * a year fragment is not a date. Ordinary non-numeric text such as "this Friday"
 * stays allowed. Models fill gaps with plausible contacts and dates; in an
 * intake those must come from the person, not the model.
 */
export function isGrounded(value: string, source: string): boolean {
  const text = source.toLowerCase();
  const emails = emailsIn(value);
  if (!emails.every((email) => text.includes(email) || emailsIn(source).includes(email))) {
    return false;
  }

  const phones = phoneSpans(value);
  const sourcePhones = phoneSpans(source);
  if (!phones.every((phone) => sourcePhones.some((span) => phonesMatch(phone, span)))) {
    return false;
  }

  const valueDates = extractDates(value);
  const sourceDates = extractDates(source);
  if (!valueDates.every((needed) => datesMatch(needed, sourceDates))) return false;

  let remainder = value;
  for (const phone of phones) remainder = remainder.replace(phone, " ");
  remainder = remainder
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}[\/.\-]\d{1,2}[\/.\-](?:\d{2}|\d{4})\b/g, " ")
    .replace(new RegExp(`\\b(?:${MONTH_NAMES})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, "gi"), " ")
    .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES})(?:,?\\s+\\d{4})?\\b`, "gi"), " ");
  const leftover = remainder.match(/\d+/g) ?? [];
  const sourceNumbers = new Set((source.match(/\d+/g) ?? []).map(Number));
  return leftover.every((n) => sourceNumbers.has(Number(n)));
}

function coerceUrgencyFlag(raw: unknown, source: string): UrgencyFlag {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    level: clampUrgency(o.level),
    reason: asStr(o.reason).trim(),
    // A date the person did not give is dropped; `reason` still states the pressure.
    deadline_note: isGrounded(asStr(o.deadline_note), source) ? asStr(o.deadline_note).trim() : "",
  };
}

/** Answers here go to the conflict check, so a placeholder is never preselected. */
const PARTY_FIELDS = new Set<IntakeFieldId>(["opposing_parties", "other_parties"]);

/** Tap-able suggestions when the model skimped. Generic; none for names or contacts. */
function seedSuggestions(id: IntakeFieldId, brief: IntakeBrief): string[] {
  switch (id) {
    case "full_name":
      return brief.contact_name ? [brief.contact_name] : [];
    case "contact_detail":
      return [];
    case "contact_method":
      return ["Phone call", "Email", "Text message"];
    case "opposing_parties":
      return ["The other person's full name", "The company / business name", "Not sure yet"];
    case "other_parties":
      return ["A witness", "A family member", "An insurance company", "No one else"];
    case "jurisdiction":
      return ["The state I live in", "Where the incident happened", "Not sure"];
    case "key_dates":
      return ["Incident date", "Court or hearing date", "Notice / deadline date", "None yet"];
    case "prior_representation":
      return ["No prior lawyer", "Consulted but did not hire", "Currently represented"];
    case "documents":
      return ["A contract or agreement", "A notice or letter", "Photos or records", "None yet"];
    case "desired_outcome":
      return ["Resolve this as quickly as possible", "Financial compensation", "Protect my rights", "Not sure yet"];
    case "urgency":
      return ["Emergency — today / this week", "Urgent — a deadline is coming", "Soon — within a month", "No rush"];
    case "budget":
      return ["Not sure yet", "Prefer a flat fee", "Hourly is fine", "Budget is limited"];
    case "how_heard":
      return ["Referral from someone I know", "Online search", "Social media", "Prior client"];
    case "matter_detail":
      return ["Additional background", "Special circumstances", "Nothing else"];
    default:
      return ["Yes", "No"];
  }
}

function fallbackIntakeField(id: IntakeFieldId, brief: IntakeBrief): IntakeField {
  const meta = INTAKE_FIELD_META[id];
  const suggestions = seedSuggestions(id, brief);
  return {
    id,
    label: meta.label,
    help: meta.help ?? null,
    suggestions,
    recommended: PARTY_FIELDS.has(id) ? "" : (suggestions[0] ?? ""),
    required: REQUIRED_INTAKE_FIELDS.has(id),
    input_type: meta.input_type,
  };
}

/**
 * Coerce messy model output into a valid IntakeElicitation: keep only known ids,
 * ≥2 suggestions each (seeded if the model skimped), recommended in-suggestions,
 * required flags for the load-bearing fields, missing baseline fields backfilled,
 * stable order by fieldsForArea. Mirrors playbook-from-doc's repairElicitBrief.
 */
export function repairElicitIntake(raw: unknown, brief: IntakeBrief): IntakeElicitation {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const fieldsIn = Array.isArray(o.fields) ? o.fields : [];
  const fields: IntakeField[] = [];
  const seen = new Set<IntakeFieldId>();

  for (const f of fieldsIn) {
    const row = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    const id = String(row.id ?? "") as IntakeFieldId;
    if (!KNOWN_FIELD_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);

    const meta = INTAKE_FIELD_META[id];
    let suggestions = (Array.isArray(row.suggestions) ? row.suggestions : [])
      .map((s) => asStr(s).trim())
      .filter(Boolean);
    let recommended = asStr(row.recommended).trim();
    if (id === "contact_detail" || id === "full_name") {
      // Only what the person wrote may be offered. With nothing, the field starts empty.
      // Required name/contact fields may have fewer than two suggestions after this
      // filter: inventing a phone, email or name would be worse than an empty list.
      suggestions = suggestions.filter((s) =>
        id === "full_name" ? isGroundedName(s, brief) : groundedContact(s, brief.narrative)
      );
      if (id === "full_name" && brief.contact_name) {
        suggestions = [...new Set([brief.contact_name, ...suggestions])];
      }
      recommended = suggestions.includes(recommended) ? recommended : (suggestions[0] ?? "");
    } else if (PARTY_FIELDS.has(id)) {
      suggestions = suggestions.filter((s) =>
        isPlaceholderAnswer(s) || nameAppears(s, brief.narrative)
      );
      if (suggestions.length < 2) suggestions = seedSuggestions(id, brief);
      if (!recommended || isPlaceholderAnswer(recommended) || !suggestions.includes(recommended)) {
        recommended = "";
      }
    } else if (id === "key_dates") {
      suggestions = suggestions.filter((s) => isPlaceholderAnswer(s) || isGrounded(s, brief.narrative));
      if (suggestions.length < 2) suggestions = seedSuggestions(id, brief);
      if (!recommended || !suggestions.includes(recommended) || !isGrounded(recommended, brief.narrative)) {
        recommended = suggestions.find((s) => isPlaceholderAnswer(s) || isGrounded(s, brief.narrative)) ?? "";
      }
    } else {
      if (suggestions.length < 2) suggestions = seedSuggestions(id, brief);
      if (!recommended) recommended = suggestions[0] ?? "";
    }
    if (recommended && !suggestions.includes(recommended) && !PARTY_FIELDS.has(id) && id !== "contact_detail" && id !== "full_name") {
      suggestions = [recommended, ...suggestions];
    }
    if ((id === "contact_detail" || id === "full_name") && recommended && !suggestions.includes(recommended)) {
      recommended = suggestions[0] ?? "";
    }

    fields.push({
      id,
      label: asStr(row.label).trim() || meta.label,
      help: row.help == null ? (meta.help ?? null) : asStr(row.help),
      suggestions,
      recommended,
      required: Boolean(row.required) || REQUIRED_INTAKE_FIELDS.has(id),
      input_type: row.input_type === "textarea" || row.input_type === "text"
        ? row.input_type
        : meta.input_type,
    });
  }

  // Backfill baseline fields the model omitted so the form is always usable.
  for (const id of fieldsForArea(brief.matter_area)) {
    if (!seen.has(id)) {
      seen.add(id);
      fields.push(fallbackIntakeField(id, brief));
    }
  }

  // Stable order = fieldsForArea order; extra known ids fall to the end.
  const order = fieldsForArea(brief.matter_area);
  const rank = (id: IntakeFieldId) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  fields.sort((a, b) => rank(a.id) - rank(b.id));

  const urgency_flag = o.urgency_flag == null ? null : coerceUrgencyFlag(o.urgency_flag, brief.narrative);

  return {
    intro: asStr(o.intro).trim() ||
      "A few quick questions so we can open your file correctly.",
    detected_area: asStr(o.detected_area).trim() || matterAreaLabel(brief.matter_area),
    // Staff persona never gets empathy filler.
    empathy_note: brief.persona === "staff" ? "" : asStr(o.empathy_note).trim(),
    urgency_flag,
    fields,
  };
}

/** Case-insensitive name key for de-duping conflict parties. */
function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function groundedContact(value: string, source: string): boolean {
  return Boolean(value.trim()) && /\d|@/.test(value) && isGrounded(value, source);
}

function splitPartyAnswers(value: string): string[] {
  return value.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
}

/**
 * Coerce model output into a valid FinalizeIntakeResponse: conflict_parties
 * deduped with valid roles and the client always included (by known name),
 * urgency clamped, next_steps non-empty, contact/jurisdiction backfilled from
 * the confirmed answers. Mirrors playbook-from-doc's repairExtract.
 */
export function repairFinalizeIntake(
  raw: unknown,
  brief: IntakeBrief,
  answers: Record<string, string>,
): FinalizeIntakeResponse {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ans = answers ?? {};

  const realAnswers = Object.fromEntries(
    Object.entries(ans).map(([key, value]) => [key, isPlaceholderAnswer(String(value ?? "")) ? "" : String(value ?? "")]),
  );
  const source = [
    brief.narrative,
    brief.contact_name,
    ...Object.values(realAnswers),
  ].join("\n");

  // Conflict parties: keep only names the person wrote; ensure the client is present.
  const partiesIn = Array.isArray(o.conflict_parties) ? o.conflict_parties : [];
  const byName = new Map<string, ConflictParty>();
  for (const p of partiesIn) {
    const row = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const name = asStr(row.name).trim();
    if (!name || isPlaceholderAnswer(name) || !nameAppears(name, source)) continue;
    const key = nameKey(name);
    if (!byName.has(key)) byName.set(key, { name, role: asConflictRole(row.role) });
  }

  const backfill: Array<[string, ConflictRole]> = [
    [realAnswers.full_name ?? "", "client"],
    ...splitPartyAnswers(realAnswers.opposing_parties ?? "").map((name) => [name, "opposing"] as [string, ConflictRole]),
    ...splitPartyAnswers(realAnswers.other_parties ?? "").map((name) => [name, "related"] as [string, ConflictRole]),
  ];
  for (const [name, role] of backfill) {
    if (!name || isPlaceholderAnswer(name)) continue;
    const key = nameKey(name);
    if (!byName.has(key)) byName.set(key, { name, role });
  }

  const clientName = (brief.contact_name || realAnswers.full_name || "").trim();
  if (clientName && !isPlaceholderAnswer(clientName)) {
    const key = nameKey(clientName);
    // The client always wins the "client" role even if the model tagged them otherwise.
    byName.set(key, { name: byName.get(key)?.name || clientName, role: "client" });
  }
  const conflict_parties = Array.from(byName.values());

  let next_steps = (Array.isArray(o.next_steps) ? o.next_steps : [])
    .map((s) => asStr(s).trim())
    .filter(Boolean);
  if (next_steps.length === 0) {
    next_steps = ["A member of the firm will review your intake and follow up with you."];
  }

  return {
    summary: asStr(o.summary).trim(),
    jurisdiction: asStr(o.jurisdiction).trim() || asStr(ans.jurisdiction).trim(),
    conflict_parties,
    urgency: coerceUrgencyFlag(o.urgency, source),
    next_steps,
    contact_method: asStr(o.contact_method).trim() || asStr(ans.contact_method).trim(),
    contact_detail: (() => {
      const confirmed = asStr(realAnswers.contact_detail).trim();
      const modeled = asStr(o.contact_detail).trim();
      if (modeled && groundedContact(modeled, source)) return modeled;
      return confirmed;
    })(),
  };
}

/** Final gate before use: summary present and conflict_parties an array. */
export function assertFinalizeIntake(res: FinalizeIntakeResponse): void {
  if (!res || typeof res !== "object") throw new Error("finalize: missing response");
  if (!res.summary || !res.summary.trim()) throw new Error("finalize: missing summary");
  if (!Array.isArray(res.conflict_parties)) {
    throw new Error("finalize: conflict_parties must be an array");
  }
}

/**
 * Guard a client-supplied IntakeRecord before persisting. Throws if the identity
 * fields (reference/persona/matter_area/contact_name) or summary are missing, or
 * if conflict_parties is not an array. Mirrors `assertFinalizeIntake`'s style.
 */
export function assertIntakeRecord(r: IntakeRecord): void {
  if (!r || typeof r !== "object") throw new Error("intake: missing record");
  if (!r.reference || !String(r.reference).trim()) throw new Error("intake: missing reference");
  if (!r.persona || !String(r.persona).trim()) throw new Error("intake: missing persona");
  if (!r.matter_area || !String(r.matter_area).trim()) throw new Error("intake: missing matter_area");
  if (!r.summary || !String(r.summary).trim()) throw new Error("intake: missing summary");
  if (!Array.isArray(r.conflict_parties)) {
    throw new Error("intake: conflict_parties must be an array");
  }
  if (!r.contact_name || !String(r.contact_name).trim()) throw new Error("intake: missing contact_name");
}
