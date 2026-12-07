# API-to-SQL Reporting Pipeline

This AI-assisted portfolio project turns earthquake catalog responses into repeatable daily reports. It fetches GeoJSON over HTTP, validates event records, saves the latest revision of each event in SQLite and exports aggregates as CSV and JSON. An analyst can compare daily event counts and depth distributions without reprocessing the original API response for every report.

## Architecture

| Layer | Implementation |
| --- | --- |
| Source and validation | [TypeScript REST client](src/source.ts) for the public USGS catalog or a [local fixture server](src/demo.ts) |
| Storage | [SQLite schema](sql/schema.sql) and [transactional upserts](src/database.ts) using Node.js 24 and its built-in SQLite module |
| Analytics | SQL for [daily aggregation](sql/daily.sql) and [window-level totals and depth groups](sql/summary.sql) |
| Delivery | [CLI](src/cli.ts) that writes SQLite, CSV and JSON files, with a reproducible Docker image |

The pipeline has no runtime npm dependencies. Node's built-in test runner executes the [test suite](tests) against controlled HTTP responses, temporary SQLite databases and the CLI.

## Installation and usage

Use Node.js 24. The offline demo starts a temporary HTTP server on loopback and uses the same fetch, validation, storage and report path as a live ingestion.

```bash
npm ci
npm test
npm run demo
```

Query the public USGS catalog without an API key:

```bash
npm start -- ingest --from 2026-01-05 --to 2026-01-08 --dir artifacts/live
npm start -- report --from 2026-01-06 --to 2026-01-08 --dir artifacts/live
```

Dates use UTC, with an inclusive start and exclusive end. The query accepts windows of 1–366 days. Use separate output directories for the demo and live data. The `report` command queries an existing local database without calling the API.

| Output | Contents |
| --- | --- |
| `events.sqlite` | Validated event IDs, observation and revision times, magnitude, longitude, latitude and depth |
| `daily.csv` | One row per UTC day with event count, mean and maximum magnitude, and maximum depth |
| `summary.json` | Catalog, query window, minimum magnitude, overall KPIs, depth counts and the daily series |

### Docker

```bash
docker build -t api-to-sql-reporting-pipeline .
docker run --rm --network none \
  --mount type=volume,source=quake-reports,target=/app/artifacts \
  api-to-sql-reporting-pipeline
docker run --rm --network none \
  --mount type=volume,source=quake-reports,target=/app/artifacts \
  --entrypoint cat api-to-sql-reporting-pipeline /app/artifacts/demo/daily.csv
```

The runtime image runs as a non-root user. Live ingestion inside Docker needs outbound HTTPS access. For a build behind a TLS-inspecting proxy, pass the trusted certificate as a BuildKit secret with `docker build --secret id=proxy_ca,src=/path/to/ca.pem -t api-to-sql-reporting-pipeline .`. The build does not copy the certificate into the image.

## Data quality and methodology

- **Source.** Live data comes from the [USGS Earthquake Catalog API](https://earthquake.usgs.gov/fdsnws/event/1/) in [GeoJSON format](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php). The pipeline selects earthquakes of magnitude 4.5 or greater. The checked-in demo fixture is independently constructed and entirely synthetic.
- **Network failures.** A request has a 10-second timeout. Network errors, HTTP 408, 429 and server errors can trigger up to three total attempts with bounded backoff and `Retry-After` handling. Permanent HTTP errors and malformed JSON fail immediately.
- **Validation.** The pipeline requires a GeoJSON feature collection. It checks event type, ID, timestamps, magnitude and Point coordinates. Invalid rows are counted and skipped. A malformed envelope, all-invalid batch or response at the row limit fails before database writes.
- **Duplicates and revisions.** Duplicate IDs in a response collapse to the newest valid source revision. SQLite reingestion inserts new IDs and updates records only when the source revision time increases. A successful ingestion reports received, invalid, duplicate, inserted, updated and unchanged counts.
- **Metrics.** Depth groups use <70 km, 70 to <300 km and ≥300 km. SQL calculates the window-level mean from all included events. A day without stored events has a count of zero, with blank CSV cells or JSON `null` for the other metrics.

## Example results

The demo returns eight fixture records. Two fail validation and one is an older duplicate, leaving five events. On a second run against the same SQLite file, all five records remain unchanged and no rows are added.

| UTC day | Earthquakes | Max magnitude | Deepest event |
| --- | ---: | ---: | ---: |
| 2026-01-05 | 2 | 5.2 | 40 km |
| 2026-01-06 | 1 | 6.3 | 125 km |
| 2026-01-07 | 0 | — | — |
| 2026-01-08 | 2 | 5.9 | 350 km |

[Example CSV](docs/example-daily.csv) · [Example JSON](docs/example-summary.json)

## Testing and limitations

Run `npm test` to verify retry and timeout behavior, empty or malformed responses, deduplication, revision ordering, transaction rollback, UTC boundaries and the CLI end to end. [GitHub Actions](.github/workflows/tests.yml) also runs the demo and builds and runs the container with external networking disabled.

The live catalog can revise events over time. Each database stores the latest received revision keyed by the catalog ID. It does not reconcile upstream deletions, retain a revision history or track which days were previously fetched. Days without stored rows can therefore represent either zero events or incomplete ingestion. The API request is capped at 10,000 rows. Use smaller windows if needed. A production integration could add a coverage ledger and track catalog changes and event ID merges. The reports describe catalog observations and do not estimate seismic risk.
