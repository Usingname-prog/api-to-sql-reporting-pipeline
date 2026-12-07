import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { withLocalServer } from "../src/demo.js";
import { catalogUrl, fetchCatalog, normalize } from "../src/source.js";
import { parseWindow } from "../src/window.js";

const window = parseWindow("2026-01-05", "2026-01-09");
const demo = JSON.parse(await readFile(new URL("../../fixtures/demo-catalog.geojson", import.meta.url), "utf8"));

test("UTC range validates calendar dates and makes the end boundary exclusive", () => {
  assert.throws(() => parseWindow("2026-02-29", "2026-03-01"), /calendar date/);
  assert.throws(() => parseWindow("2026-01-09", "2026-01-09"), /exclusive end/);
  assert.throws(() => parseWindow("2026-01-01", "2027-01-15"), /366 days/);
  const url = catalogUrl(window);
  assert.equal(url.searchParams.get("starttime"), "2026-01-05T00:00:00.000Z");
  assert.equal(url.searchParams.get("endtime"), "2026-01-08T23:59:59.999Z");
  assert.equal(url.searchParams.get("minmagnitude"), "4.5");
});

test("normalization discards invalid records and keeps the newest version per event ID", () => {
  const batch = normalize(demo, window);
  assert.deepEqual([batch.received, batch.invalid, batch.duplicates, batch.events.length], [8, 2, 1, 5]);
  assert.equal(batch.events.find(event => event.id === "demo-c")?.magnitude, 6.3);
});

test("normalization rejects corrupt envelopes, exhausted limits and all-invalid batches", () => {
  assert.throws(() => normalize({ features: [] }, window), /FeatureCollection/);
  assert.throws(() => normalize({ ...demo, features: new Array(10_000).fill(null) }, window), /smaller date window/);
  assert.throws(() => normalize({ ...demo, features: [null] }, window), /every record/);
});

test("the first instant is accepted and the exclusive end is filtered", () => {
  const template = demo.features[0];
  const features = [
    { ...template, id: "first", properties: { ...template.properties, time: window.startMs } },
    { ...template, id: "next", properties: { ...template.properties, time: window.endMs } },
  ];
  const batch = normalize({ ...demo, features }, window);
  assert.deepEqual(batch.events.map(event => event.id), ["first"]);
  assert.equal(batch.invalid, 1);
});

test("503 and 429 are retried and Retry-After influences the delay", async () => {
  let requests = 0;
  const delays: number[] = [];
  await withLocalServer((_, response) => {
    requests++;
    if (requests === 1) response.writeHead(503).end();
    else if (requests === 2) response.writeHead(429, { "retry-after": "2" }).end();
    else response.end(JSON.stringify(demo));
  }, async url => {
    assert.deepEqual(await fetchCatalog(url, { wait: async delay => { delays.push(delay); } }), demo);
  });
  assert.equal(requests, 3);
  assert.deepEqual(delays, [250, 2_000]);
});

test("HTTP 400 and malformed JSON each fail after one request", async () => {
  for (const [status, message] of [[400, /HTTP 400/], [200, /invalid JSON/]] as const) {
    let requests = 0;
    await withLocalServer((_, response) => {
      requests++;
      response.writeHead(status).end("<");
    }, async url => {
      await assert.rejects(fetchCatalog(url, { wait: async () => {} }), message);
    });
    assert.equal(requests, 1);
  }
});

test("a timeout stays bounded to three attempts", async () => {
  const delays: number[] = [];
  await withLocalServer(() => {}, async url => {
    await assert.rejects(fetchCatalog(url, {
      timeoutMs: 40,
      wait: async delay => { delays.push(delay); },
    }), /timed out.*3 attempts/);
  });
  assert.deepEqual(delays, [250, 500]);
});

test("a 204 catalog response represents an empty result", async () => {
  await withLocalServer((_, response) => response.writeHead(204).end(), async url => {
    assert.deepEqual(normalize(await fetchCatalog(url), window), {
      received: 0, invalid: 0, duplicates: 0, events: [],
    });
  });
});
