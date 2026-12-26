import { test } from "bun:test";
import assert from "node:assert/strict";
import { fetchIntake, fetchIntakes } from "../frontend/firm_session.ts";

test("firm read requests send the supplied bearer token and surface failures", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; authorization: string | null }> = [];
  try {
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("authorization") });
      if (url === "/api/intakes") return Promise.resolve(Response.json({ intakes: [] }));
      if (url === "/api/intakes/9") return Promise.resolve(Response.json({ intake: { id: 9 } }));
      return Promise.resolve(new Response("Unauthorized", { status: 401 }));
    }) as typeof fetch;
    assert.deepEqual(await fetchIntakes("example-token"), []);
    assert.deepEqual((await fetchIntake(9, "example-token")).id, 9);
    await assert.rejects(() => fetchIntake(3, "wrong-token"), /401/);
    assert.deepEqual(calls, [
      { url: "/api/intakes", authorization: "Bearer example-token" },
      { url: "/api/intakes/9", authorization: "Bearer example-token" },
      { url: "/api/intakes/3", authorization: "Bearer wrong-token" },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
