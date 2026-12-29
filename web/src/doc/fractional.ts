// Fractional index keys, the same as the server's FractionalIndex: a key that sorts between two others (base 62, ordinal order).
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function between(a: string | null | undefined, b: string | null | undefined): string {
  if (a != null && b != null && !(a < b)) throw new Error(`${a} isn't before ${b}.`);
  const lo = a ?? '';
  let hi: string | null = b ?? null;
  let out = '';
  for (let i = 0; ; i++) {
    const l = i < lo.length ? DIGITS.indexOf(lo[i]) : 0;
    const h = hi == null ? DIGITS.length : i < hi.length ? DIGITS.indexOf(hi[i]) : DIGITS.length;
    if (h - l > 1) return out + DIGITS[(l + h) >> 1];
    out += DIGITS[l];
    if (hi != null && h > l) hi = null;
  }
}

/** n keys in order after a and before b. */
export function nBetween(a: string | null | undefined, b: string | null | undefined, n: number): string[] {
  const keys: string[] = [];
  let prev = a ?? null;
  for (let i = 0; i < n; i++) { prev = between(prev, b); keys.push(prev); }
  return keys;
}

/** Plain string comparison by UTF-16 code units, which matches the server's ordinal order for these characters. */
export const compareKeys = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
