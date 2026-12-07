import { setTimeout as sleep } from "node:timers/promises";
import type { Window } from "./window.js";

export const MINIMUM_MAGNITUDE = 4.5;
export const RESPONSE_LIMIT = 10_000;

export interface Event {
  id: string;
  occurredMs: number;
  updatedMs: number;
  magnitude: number;
  longitude: number;
  latitude: number;
  depthKm: number;
}

export interface Batch {
  events: Event[];
  received: number;
  invalid: number;
  duplicates: number;
}

export function catalogUrl(window: Window): URL {
  const url = new URL("https://earthquake.usgs.gov/fdsnws/event/1/query");
  url.search = new URLSearchParams({
    format: "geojson",
    eventtype: "earthquake",
    starttime: new Date(window.startMs).toISOString(),
    endtime: new Date(window.endMs - 1).toISOString(),
    minmagnitude: String(MINIMUM_MAGNITUDE),
    orderby: "time-asc",
    limit: String(RESPONSE_LIMIT),
  }).toString();
  return url;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function eventFrom(feature: unknown, window: Window): Event | undefined {
  if (!object(feature) || feature.type !== "Feature" ||
      typeof feature.id !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(feature.id) ||
      !object(feature.properties) || !object(feature.geometry) ||
      feature.geometry.type !== "Point" || !Array.isArray(feature.geometry.coordinates)) {
    return undefined;
  }
  const { type, time, updated, mag } = feature.properties;
  const [longitude, latitude, depthKm] = feature.geometry.coordinates;
  if (type !== "earthquake" || !finite(time) || !Number.isSafeInteger(time) ||
      time < window.startMs || time >= window.endMs ||
      !finite(updated) || !Number.isSafeInteger(updated) ||
      !finite(mag) || mag < MINIMUM_MAGNITUDE ||
      !finite(longitude) || longitude < -180 || longitude > 180 ||
      !finite(latitude) || latitude < -90 || latitude > 90 || !finite(depthKm)) {
    return undefined;
  }
  return { id: feature.id, occurredMs: time, updatedMs: updated, magnitude: mag, longitude, latitude, depthKm };
}

export function normalize(payload: unknown, window: Window): Batch {
  if (!object(payload) || payload.type !== "FeatureCollection" || !Array.isArray(payload.features)) {
    throw new Error("Expected a GeoJSON FeatureCollection from the catalog.");
  }
  if (payload.features.length >= RESPONSE_LIMIT) {
    throw new Error("The catalog reached the response limit. Use a smaller date window.");
  }
  let invalid = 0;
  let duplicates = 0;
  const unique = new Map<string, Event>();
  for (const feature of payload.features as unknown[]) {
    const event = eventFrom(feature, window);
    if (!event) {
      invalid++;
      continue;
    }
    const previous = unique.get(event.id);
    if (previous) duplicates++;
    if (!previous || event.updatedMs > previous.updatedMs) unique.set(event.id, event);
  }
  if (invalid > 0 && invalid === payload.features.length) {
    throw new Error("The catalog returned records, but every record failed validation.");
  }
  return { events: [...unique.values()], received: payload.features.length, invalid, duplicates };
}

class RequestError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly retryAfterMs = 0) {
    super(message);
  }
}

function retryDelay(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(5_000, Math.max(0, ms)) : 0;
}

async function request(url: URL, timeoutMs: number): Promise<unknown> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/geo+json, application/json" },
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new RequestError(`Catalog returned HTTP ${response.status}.`, retryable,
        retryDelay(response.headers.get("retry-after")));
    }
    if (response.status === 204) return { type: "FeatureCollection", features: [] };
    return await response.json();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    if (error instanceof SyntaxError) throw new RequestError("The catalog returned invalid JSON.", false);
    throw new RequestError("Catalog network request failed or timed out.", true);
  }
}

export async function fetchCatalog(
  url: URL,
  { timeoutMs = 10_000, wait = sleep }: { timeoutMs?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<unknown> {
  const attempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      return await request(url, timeoutMs);
    } catch (error) {
      if (!(error instanceof RequestError) || !error.retryable) throw error;
      if (attempt === attempts) {
        throw new Error(`${error.message} Failed after ${attempts} attempts.`, { cause: error });
      }
      await wait(Math.max(error.retryAfterMs, 250 * 2 ** (attempt - 1)));
    }
  }
}
