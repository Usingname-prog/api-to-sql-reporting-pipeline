import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("demo uses HTTP, exports the expected report and can be safely rerun", t => {
  const directory = mkdtempSync(join(tmpdir(), "catalog-cli-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
  const run = (...args: string[]) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...args, "--dir", directory], { encoding: "utf8" }));
  const first = run("demo");
  assert.deepEqual(first.ingestion, {
    received: 8, invalid: 2, duplicates: 1, inserted: 5, updated: 0, unchanged: 0,
  });
  const result = readFileSync(join(directory, "summary.json"), "utf8");
  assert.equal(JSON.parse(result).summary.earthquakes, 5);
  assert.match(readFileSync(join(directory, "daily.csv"), "utf8"), /2026-01-07,0,,,/);
  const repeat = run("demo");
  assert.equal(repeat.ingestion.inserted, 0);
  assert.equal(repeat.ingestion.unchanged, 5);
  assert.equal(readFileSync(join(directory, "summary.json"), "utf8"), result);
  const offline = run("report", "--from", "2026-01-07", "--to", "2026-01-09");
  assert.equal(offline.earthquakes, 2);
});
