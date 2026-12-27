// Clock and ISO-8601 UTC helpers. Tests inject a Clock instead of sleeping (design §14).
// All timestamps are stored and transmitted as `Date.prototype.toISOString()` values.

/** Returns the current time in epoch milliseconds. */
export type Clock = () => number;

export const systemClock: Clock = () => Date.now();

export function nowMs(clock: Clock = systemClock): number {
  return clock();
}

/** Epoch ms -> ISO-8601 UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`). */
export function toIso(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`toIso: invalid timestamp ${ms}`);
  }
  return date.toISOString();
}

export function nowIso(clock: Clock = systemClock): string {
  return toIso(clock());
}

/** ISO-8601 string -> epoch ms. Throws RangeError when unparseable. */
export function parseIso(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new RangeError(`parseIso: invalid ISO date "${value}"`);
  }
  return ms;
}

export function isoPlusSeconds(iso: string, seconds: number): string {
  return toIso(parseIso(iso) + seconds * 1_000);
}
