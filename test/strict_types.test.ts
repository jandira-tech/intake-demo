import { test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";

test("frontend modules name event and error types", async () => {
  const dir = new URL("../frontend/", import.meta.url);
  const hits: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
    const text = await readFile(new URL(entry.name, dir), "utf8");
    text.split("\n").forEach((line, i) => {
      if (/:\s*any\b/.test(line)) hits.push(`${entry.name}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});
