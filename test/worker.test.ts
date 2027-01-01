import { afterAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import app, { type Bindings } from "../worker/index.ts";
import { cleanNarrative } from "../shared/catalog.ts";
import type { ChatInput } from "../worker/model.ts";

const brief = { persona: "client", matter_area: "employment", contact_name: "Pat Example", narrative: "" };

// The app's limiter counts every call in this file. Each test starts in a fresh window.
let clock = Date.now();
beforeEach(() => { setSystemTime(new Date(clock += 3_600_000)); });
afterAll(() => { setSystemTime(); });

/** A Worker environment whose model answers with `content` and records its input. */
function fakeEnv(content: string, extra: Partial<Bindings> = {}) {
  const calls: ChatInput[] = [];
  const env: Bindings = {
    MODEL: {
      chat: (input) => {
        calls.push(input);
        return Promise.resolve({ ok: true, text: content, inputTokens: 1, outputTokens: 1 });
      },
    },
    MODEL_CALLS: { limit: () => Promise.resolve({ success: true }) },
    ...extra,
  };
  return { env, calls };
}

let caller = 0;
const post = (path: string, body: unknown, env: Bindings, headers: Record<string, string> = {}) =>
  app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": `test-${caller++}`, ...headers },
      body: JSON.stringify(body),
    },
    env,
  );

test("the whole narrative reaches the model, however long", async () => {
  const narrative = `START ${"My employer Acme Example LLC changed my hours. ".repeat(3000)}MIDDLE-FACT ${"More detail. ".repeat(3000)}END`;
  const { env, calls } = fakeEnv("{}");
  const res = await post("/api/elicit-intake", { brief: { ...brief, narrative } }, env);
  expect(res.status).toBe(200);
  expect(calls[0]!.messages.some((m) => m.content.includes(cleanNarrative(narrative)))).toBe(true);
  expect(calls[0]!.response_format).toMatchObject({ type: "json_schema" });
});

test("a narrative has no maximum and no minimum length; only an empty one is refused", async () => {
  const { env, calls } = fakeEnv("{}");
  const long = `${"The landlord changed the locks. ".repeat(40_000)}THE-END`;
  expect((await post("/api/elicit-intake", { brief: { ...brief, narrative: long } }, env)).status).toBe(200);
  expect(calls[0]!.messages.some((m) => m.content.includes(long))).toBe(true);
  expect((await post("/api/elicit-intake", { brief: { ...brief, narrative: "Fired." } }, env)).status).toBe(200);
  expect((await post("/api/elicit-intake", { brief: { ...brief, narrative: "  " } }, env)).status).toBe(400);
  expect(calls).toHaveLength(2);
});

test("a spent monthly budget is explained", async () => {
  const { env } = fakeEnv("", { MODEL: { chat: () => Promise.resolve({ ok: false, status: 429, budget: true }) } });
  const res = await post("/api/help", { question: "q" }, env);
  expect(res.status).toBe(429);
  expect(await res.text()).toContain("AI budget for the month");
});

test("a forged X-Forwarded-For does not reset the caller's limit", async () => {
  const { env } = fakeEnv("An explanation.");
  const statuses: number[] = [];
  for (let i = 0; i < 9; i++) {
    const res = await post("/api/help", { question: "What is a retainer?" }, env, {
      "cf-connecting-ip": "one-caller",
      "x-forwarded-for": `10.0.0.${i}`,
    });
    statuses.push(res.status);
  }
  expect(statuses.at(-1)).toBe(429);
});

test("a model failure is a 502 that does not echo the request", async () => {
  const { env } = fakeEnv("", {
    MODEL: { chat: () => Promise.reject(new Error("secret narrative")) },
    MODEL_CALLS: { limit: () => Promise.resolve({ success: true }) },
  });
  const res = await app.request("/api/help", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "fail" },
    body: JSON.stringify({ question: "q" }),
  }, env);
  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain("secret narrative");
});

test("the public demo stores nothing and its records cannot be read", async () => {
  const { env } = fakeEnv("");
  expect(await (await app.request("/api/mode", {}, env)).json()).toEqual({ demo: true });
  expect((await app.request("/api/intakes", {}, env)).status).toBe(503);
});

test("a demo submit returns a DEMO reference and does not need a database", async () => {
  const { env } = fakeEnv("");
  const res = await post("/api/submit", {
    intake: {
      reference: "",
      persona: "client",
      matter_area: "employment",
      contact_name: "Pat Example",
      narrative: "I was fired.",
      summary: "Employment intake.",
      conflict_parties: [{ name: "Pat Example", role: "client" }],
    },
  }, env);
  expect(res.status).toBe(200);
  const body = await res.json() as { ok: boolean; demo: boolean; reference: string };
  expect(body.ok).toBe(true);
  expect(body.demo).toBe(true);
  expect(body.reference.startsWith("DEMO-")).toBe(true);
});

test("a token without a database fails closed", async () => {
  const { env } = fakeEnv("", { ADMIN_TOKEN: "t" });
  expect((await app.request("/api/intakes", { headers: { Authorization: "Bearer t" } }, env)).status).toBe(503);
});
