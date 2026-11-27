/**
 * Time parsing shared by panels that read raw timestamps.
 *
 * The backend serializes `UInt64` as a decimal string, so `Number(value)` is the
 * only correct conversion — `new Date(string)` would interpret a bare digit
 * string as a year and produce nonsense.
 */

export function parseTs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}
