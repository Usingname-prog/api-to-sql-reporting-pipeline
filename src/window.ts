export interface Window {
  from: string;
  to: string;
  startMs: number;
  endMs: number;
}

const DAY_MS = 86_400_000;

function midnight(day: string): number {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(ms) ||
      new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new Error(`Invalid calendar date: ${day}. Use YYYY-MM-DD.`);
  }
  return ms;
}

export function parseWindow(from: string, to: string): Window {
  const startMs = midnight(from);
  const endMs = midnight(to);
  if (endMs <= startMs || endMs - startMs > 366 * DAY_MS) {
    throw new Error("The exclusive end date must be 1–366 days after the start.");
  }
  return { from, to, startMs, endMs };
}
