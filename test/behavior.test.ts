import { test } from "bun:test";
import { Hono } from "hono";
import { protectReads } from "../worker/auth.ts";
import { persistenceEnabled } from "../worker/mode.ts";
import { createLimiter, LIMITS } from "../worker/ratelimit.ts";
import { fieldsForArea, isEscalatingUrgency, MATTER_AREAS } from "../shared/catalog.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

test("admin read routes fail closed and require the configured bearer token", async () => {
  let token: string | undefined;
  const app = new Hono();
  protectReads(app, () => token);
  app.get("/api/intakes", (c) => c.json({ intakes: [] }));
  app.get("/api/intakes/:id", (c) => c.json({ id: c.req.param("id") }));
  assert((await app.request("/api/intakes")).status === 503, "unset token must fail closed");
  token = "test-secret";
  assert((await app.request("/api/intakes/1")).status === 401, "missing token must fail");
  assert((await app.request("/api/intakes", { headers: { Authorization: "Bearer wrong" } })).status === 401, "wrong token must fail");
  assert((await app.request("/api/intakes/1", { headers: { Authorization: "Bearer test-secret" } })).status === 200, "valid token must pass");
});

test("demo mode does not enable storage without a nonblank token", () => {
  assert(!persistenceEnabled(undefined), "unset token");
  assert(!persistenceEnabled("  "), "blank token");
  assert(persistenceEnabled("secret"), "configured token");
});

test("model limiter resets the global window and retains per-client limits", () => {
  let now = 0;
  const limiter = createLimiter(() => now);
  for (let i = 0; i < LIMITS.perIp; i++) assert(limiter.take("client").ok, "calls within limit pass");
  assert(!limiter.take("client").ok, "per-client limit applies");
  for (let i = LIMITS.perIp; i < LIMITS.global; i++) assert(limiter.take(`other-${i}`).ok, "other clients still fit");
  assert(!limiter.take("last").ok, "global limit applies across clients");
  now += LIMITS.globalWindowMs;
  assert(limiter.take("last").ok, "global window expires");
  assert(!limiter.take("client").ok, "per-client limit remains in effect");
  now += LIMITS.perIpWindowMs;
  assert(limiter.take("client").ok, "per-client window expires");
});

test("every matter has unique elicitation fields and urgent cases escalate", () => {
  for (const area of MATTER_AREAS) {
    const fields = fieldsForArea(area.id);
    assert(fields.length > 0 && new Set(fields).size === fields.length, `invalid fields for ${area.id}`);
  }
  assert(isEscalatingUrgency("emergency") && isEscalatingUrgency("urgent"), "urgent cases escalate");
  assert(!isEscalatingUrgency("routine"), "routine cases do not escalate");
});
