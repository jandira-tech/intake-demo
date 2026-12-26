// Limits on the routes that call the model, so one visitor cannot run up the
// Workers AI bill: 8 calls per caller per 10 minutes, 12 per minute overall, and
// a body-size cap. Counters live in this isolate's memory, so they are
// approximate; the MODEL_CALLS rate-limit binding in wrangler.jsonc adds a cap
// per Cloudflare location. No D1 or model imports, so it is testable offline.
import type { Context, Env, Hono, Next } from "hono";

export const LIMITS = { perIp: 8, perIpWindowMs: 600_000, global: 12, globalWindowMs: 60_000 };

/** Pure decision from the counts already in the two windows. */
export function decide(perIpCount: number, globalCount: number): { ok: boolean; retryAfterS?: number } {
  if (globalCount >= LIMITS.global) return { ok: false, retryAfterS: Math.ceil(LIMITS.globalWindowMs / 1000) };
  if (perIpCount >= LIMITS.perIp) return { ok: false, retryAfterS: Math.ceil(LIMITS.perIpWindowMs / 1000) };
  return { ok: true };
}

export interface Limiter {
  /** Record a call if allowed; returns the decision. */
  take(ip: string): { ok: boolean; retryAfterS?: number };
}

export function createLimiter(now: () => number = Date.now): Limiter {
  const perIp = new Map<string, number[]>();
  let global: number[] = [];
  return {
    take(ip: string) {
      const t = now();
      global = global.filter((x) => t - x < LIMITS.globalWindowMs);
      const mine = (perIp.get(ip) ?? []).filter((x) => t - x < LIMITS.perIpWindowMs);
      const verdict = decide(mine.length, global.length);
      if (verdict.ok) {
        mine.push(t);
        global.push(t);
      }
      if (mine.length) perIp.set(ip, mine);
      else perIp.delete(ip);
      return verdict;
    },
  };
}

/** Set by Cloudflare. X-Forwarded-For can be forged by the caller, so it is not read. */
function callerIp(c: Context): string {
  return c.req.header("cf-connecting-ip") ?? "unknown";
}

/** Install the caps on the model routes. Call BEFORE the routes are declared. */
export function limitModelCalls<E extends Env>(
  app: Hono<E>,
  paths: string[],
  limiter: Limiter,
  maxBytes: number,
  locationAllows: (c: Context) => Promise<boolean> = () => Promise.resolve(true),
): void {
  const gate = async (c: Context, next: Next) => {
    // Measured, not read from Content-Length, which the caller controls.
    const length = (await c.req.raw.clone().arrayBuffer()).byteLength;
    if (length > maxBytes) {
      return c.json({ error: `request too large (max ${Math.round(maxBytes / 1024)} KB)` }, 413);
    }
    const verdict = limiter.take(callerIp(c));
    if (!verdict.ok || !(await locationAllows(c))) {
      c.header("Retry-After", String(verdict.retryAfterS ?? 60));
      return c.json({ error: "Too many requests to the model; try again in a minute." }, 429);
    }
    await next();
  };
  for (const path of paths) app.use(path, gate);
}
