import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MINIMUM_MAGNITUDE, type Batch } from "./source.js";
import type { Window } from "./window.js";

export type Catalog = "demo" | "usgs";

interface DailyRow {
  day: string;
  earthquakes: number;
  mean_magnitude: number | null;
  max_magnitude: number | null;
  deepest_km: number | null;
}

type Summary = Omit<DailyRow, "day"> & { shallow: number; intermediate: number; deep: number };

export interface Report {
  catalog: Catalog;
  window_utc: { from: string; to_exclusive: string };
  minimum_magnitude: number;
  summary: Summary;
  daily: DailyRow[];
}

function sql(filename: string): string {
  return readFileSync(new URL(`../../sql/${filename}`, import.meta.url), "utf8");
}

function transaction<T>(db: DatabaseSync, begin: string, operation: () => T): T {
  db.exec(begin);
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function getCatalog(db: DatabaseSync): Catalog {
  const name = db.prepare("SELECT name FROM catalog_metadata WHERE singleton = 1").get()?.name;
  if (name !== "demo" && name !== "usgs") throw new Error("The database has no recognized catalog.");
  return name;
}

export function storeBatch(filename: string, catalog: Catalog, batch: Batch) {
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(sql("schema.sql"));
    return transaction(db, "BEGIN IMMEDIATE", () => {
      db.prepare("INSERT OR IGNORE INTO catalog_metadata (singleton, name) VALUES (1, ?)").run(catalog);
      if (getCatalog(db) !== catalog) {
        throw new Error("This database belongs to another catalog. Use a separate output directory.");
      }

      const find = db.prepare("SELECT source_updated_ms FROM earthquake_events WHERE event_id = ?");
      const store = db.prepare(`
        INSERT INTO earthquake_events VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(event_id) DO UPDATE SET
          occurred_ms = excluded.occurred_ms,
          source_updated_ms = excluded.source_updated_ms,
          magnitude = excluded.magnitude,
          longitude = excluded.longitude,
          latitude = excluded.latitude,
          depth_km = excluded.depth_km
        WHERE excluded.source_updated_ms > earthquake_events.source_updated_ms
      `);
      let inserted = 0;
      let updated = 0;
      let unchanged = 0;
      for (const event of batch.events) {
        const previous = find.get(event.id);
        const { changes } = store.run(event.id, event.occurredMs, event.updatedMs,
          event.magnitude, event.longitude, event.latitude, event.depthKm);
        if (!changes) unchanged++;
        else if (previous) updated++;
        else inserted++;
      }
      return { received: batch.received, invalid: batch.invalid, duplicates: batch.duplicates,
        inserted, updated, unchanged };
    });
  } finally {
    db.close();
  }
}

export function queryReport(filename: string, window: Window): Report {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const { startMs, endMs } = window;
    return transaction(db, "BEGIN", () => ({
      catalog: getCatalog(db),
      window_utc: { from: window.from, to_exclusive: window.to },
      minimum_magnitude: MINIMUM_MAGNITUDE,
      summary: db.prepare(sql("summary.sql")).get(startMs, endMs) as unknown as Summary,
      daily: db.prepare(sql("daily.sql")).all(startMs, endMs, startMs, endMs) as unknown as DailyRow[],
    }));
  } finally {
    db.close();
  }
}
