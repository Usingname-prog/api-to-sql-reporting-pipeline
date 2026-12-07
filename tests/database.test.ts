import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { queryReport, storeBatch } from "../src/database.js";
import type { Event } from "../src/source.js";
import { parseWindow } from "../src/window.js";

const window = parseWindow("2026-01-05", "2026-01-08");
const event: Event = {
  id: "event", occurredMs: window.startMs, updatedMs: window.startMs + 1_000,
  magnitude: 4.8, longitude: 40, latitude: -30, depthKm: 33,
};

const batch = (...events: Event[]) => ({ events, received: events.length, invalid: 0, duplicates: 0 });

function database(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "catalog-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "events.sqlite");
}

test("reingest is idempotent and only newer revisions replace stored records", t => {
  const path = database(t);
  assert.equal(storeBatch(path, "demo", batch(event)).inserted, 1);
  assert.equal(storeBatch(path, "demo", batch(event)).unchanged, 1);
  assert.equal(storeBatch(path, "demo", batch({ ...event, magnitude: 6 })).unchanged, 1);
  assert.equal(storeBatch(path, "demo", batch({ ...event, magnitude: 6, updatedMs: event.updatedMs + 1 })).updated, 1);
  assert.equal(storeBatch(path, "demo", batch(event)).unchanged, 1);
  assert.equal(queryReport(path, window).summary.max_magnitude, 6);
});

test("SQL covers empty UTC days and assigns depth bands at both cutoffs", t => {
  const path = database(t);
  storeBatch(path, "demo", batch(
    event,
    { ...event, id: "last-ms", occurredMs: window.startMs + 86_400_000 - 1, depthKm: 70 },
    { ...event, id: "last-day", occurredMs: window.endMs - 1, depthKm: 300, magnitude: 7.1 },
    { ...event, id: "beyond", occurredMs: window.endMs, magnitude: 8 },
  ));
  const report = queryReport(path, window);
  assert.deepEqual({ ...report.summary }, {
    earthquakes: 3, mean_magnitude: 5.57, max_magnitude: 7.1, deepest_km: 300,
    shallow: 1, intermediate: 1, deep: 1,
  });
  assert.deepEqual(report.daily.map(day => day.earthquakes), [2, 0, 1]);
  assert.equal(report.daily[1]?.mean_magnitude, null);
});

test("source isolation prevents fixture records from appearing in USGS reports", t => {
  const path = database(t);
  storeBatch(path, "demo", batch());
  assert.throws(() => storeBatch(path, "usgs", batch(event)), /another catalog/);
  assert.equal(queryReport(path, window).catalog, "demo");
  assert.equal(queryReport(path, window).summary.earthquakes, 0);
});

test("a failed row aborts the whole write transaction", t => {
  const path = database(t);
  storeBatch(path, "demo", batch());
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TRIGGER reject_test_row BEFORE INSERT ON earthquake_events
      WHEN NEW.event_id = 'reject'
      BEGIN SELECT RAISE(ABORT, 'rejected by test'); END`);
  } finally {
    db.close();
  }
  assert.throws(() => storeBatch(path, "demo", batch(event, { ...event, id: "reject" })), /rejected by test/);
  assert.equal(queryReport(path, window).summary.earthquakes, 0);
});
