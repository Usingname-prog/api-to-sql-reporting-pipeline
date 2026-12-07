import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { queryReport, storeBatch, type Catalog, type Report } from "./database.js";
import { withDemoCatalog } from "./demo.js";
import { catalogUrl, fetchCatalog, normalize } from "./source.js";
import { parseWindow, type Window } from "./window.js";

const USAGE = `Usage:
  npm start -- demo [--dir PATH]
  npm start -- ingest --from YYYY-MM-DD --to YYYY-MM-DD [--dir PATH]
  npm start -- report --from YYYY-MM-DD --to YYYY-MM-DD [--dir PATH]

Dates are UTC. The end date is exclusive. Demo and USGS use separate databases.`;

async function replaceFile(path: string, content: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { encoding: "utf8", flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function exportReport(directory: string, report: Report): Promise<void> {
  // All CSV values are controlled date strings, numbers, or null.
  const columns = ["day", "earthquakes", "mean_magnitude", "max_magnitude", "deepest_km"] as const;
  const rows = report.daily.map(row => columns.map(column => row[column] ?? "").join(","));
  await replaceFile(join(directory, "daily.csv"), [columns.join(","), ...rows, ""].join("\n"));
  await replaceFile(join(directory, "summary.json"), JSON.stringify(report, null, 2) + "\n");
}

async function ingest(url: URL, catalog: Catalog, directory: string, window: Window) {
  const batch = normalize(await fetchCatalog(url), window);
  await mkdir(directory, { recursive: true });
  return storeBatch(join(directory, "events.sqlite"), catalog, batch);
}

async function main() {
  const { positionals, values } = parseArgs({
    options: { from: { type: "string" }, to: { type: "string" },
      dir: { type: "string" }, help: { type: "boolean", short: "h" } },
    allowPositionals: true,
  });
  const [command] = positionals;
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (positionals.length !== 1 || (command !== "demo" && command !== "ingest" && command !== "report")) {
    throw new Error(USAGE);
  }

  const directory = resolve(values.dir ?? (command === "demo" ? "artifacts/demo" : "artifacts/live"));
  let window: Window;
  let ingestion;
  if (command === "demo") {
    if (values.from || values.to) throw new Error("The demo uses a fixed date window.");
    window = parseWindow("2026-01-05", "2026-01-09");
    ingestion = await withDemoCatalog(url => ingest(url, "demo", directory, window));
  } else {
    if (!values.from || !values.to) throw new Error("Both --from and --to are required.");
    window = parseWindow(values.from, values.to);
    if (command === "ingest") ingestion = await ingest(catalogUrl(window), "usgs", directory, window);
  }

  const report = queryReport(join(directory, "events.sqlite"), window);
  await exportReport(directory, report);
  console.log(JSON.stringify({ catalog: report.catalog, ingestion, earthquakes: report.summary.earthquakes }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
