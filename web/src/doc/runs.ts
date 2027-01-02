// Mixed text styles: runs over a text layer's characters that change its weight, slant, decoration, colour or add a link.
// Runs don't overlap, are sorted, and each changes something; where there's no run the layer's own style applies.
import type { DNode } from './model';

export interface TextRun {
  start: number; end: number;
  fontWeight?: number; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; href?: string;
}
export type RunStyle = Omit<TextRun, 'start' | 'end'>;
export const RUN_KEYS = ['fontWeight', 'italic', 'underline', 'strike', 'color', 'href'] as const;

const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
/** Links a published page may carry: web and mail addresses, phone numbers, and paths or anchors on the same site. */
export const HREF = /^(https?:\/\/[^\s"'<>\\]{1,1990}|mailto:[^\s"'<>\\]{1,200}|tel:[0-9+() .-]{1,40}|\/[^\s"'<>\\]{0,1990}|#[A-Za-z0-9_-]{0,100})$/;

function styleOf(r: Partial<TextRun>): RunStyle {
  const s: RunStyle = {};
  for (const k of RUN_KEYS) if (r[k] !== undefined && r[k] !== null && r[k] !== false) (s as Record<string, unknown>)[k] = r[k];
  return s;
}
const same = (a: RunStyle, b: RunStyle) => RUN_KEYS.every((k) => a[k] === b[k]);

/** The document's rule for a `runs` value (the server's Document.CheckProps checks the same). */
export function checkRuns(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length > 500) return 'Text styles are a list of up to 500 runs.';
  for (const r of v) {
    if (!r || typeof r !== 'object') return 'A text style run is an object.';
    const o = r as Record<string, unknown>;
    if (!Number.isInteger(o.start) || !Number.isInteger(o.end) || (o.start as number) < 0 || (o.end as number) <= (o.start as number)) return 'A text style run has a start before its end.';
    for (const k of Object.keys(o)) if (k !== 'start' && k !== 'end' && !(RUN_KEYS as readonly string[]).includes(k)) return `A text style run can't have ${k}.`;
    if (o.fontWeight !== undefined && (!Number.isInteger(o.fontWeight) || (o.fontWeight as number) < 100 || (o.fontWeight as number) > 900)) return 'A run\'s weight is 100–900.';
    for (const k of ['italic', 'underline', 'strike']) if (o[k] !== undefined && typeof o[k] !== 'boolean') return `A run's ${k} is true or false.`;
    if (o.color !== undefined && (typeof o.color !== 'string' || !COLOR.test(o.color))) return 'A run\'s colour is #rrggbb or #rrggbbaa.';
    if (o.href !== undefined && (typeof o.href !== 'string' || !HREF.test(o.href))) return 'A run\'s link is a web or mail address, a phone number, or a path on the site.';
  }
  return null;
}

/** Sorted, inside the text, no empty or style-less runs, neighbours with the same style merged. */
export function normalizeRuns(runs: readonly TextRun[] | null | undefined, length: number): TextRun[] {
  const out: TextRun[] = [];
  for (const r of [...(runs ?? [])].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, Math.min(length, r.start, out.length ? Math.max(r.start, out[out.length - 1].end) : r.start));
    const end = Math.max(start, Math.min(length, r.end));
    const s = styleOf(r);
    if (end <= start || !Object.keys(s).length) continue;
    const last = out[out.length - 1];
    if (last && last.end === start && same(styleOf(last), s)) last.end = end;
    else out.push({ start, end, ...s });
  }
  return out;
}

/** The pieces of [a, b): each with the run over it, if any. */
export function segments(runs: readonly TextRun[], a: number, b: number): { a: number; b: number; run: RunStyle | null }[] {
  const out: { a: number; b: number; run: RunStyle | null }[] = [];
  let at = a;
  for (const r of runs) {
    if (r.end <= at) continue;
    if (r.start >= b) break;
    if (r.start > at) out.push({ a: at, b: r.start, run: null });
    const e = Math.min(b, r.end);
    out.push({ a: Math.max(at, r.start), b: e, run: styleOf(r) });
    at = e;
  }
  if (at < b) out.push({ a: at, b, run: null });
  return out;
}

/** Sets (or, with undefined, clears) style properties over [a, b). */
export function applyStyle(runs: readonly TextRun[] | undefined, length: number, a: number, b: number, patch: Partial<RunStyle>): TextRun[] {
  const norm = normalizeRuns(runs, length);
  const pieces = segments(norm, 0, length).flatMap((p) => {
    if (p.b <= a || p.a >= b) return [p];
    const parts = [] as typeof p[];
    if (p.a < a) parts.push({ a: p.a, b: a, run: p.run });
    parts.push({ a: Math.max(p.a, a), b: Math.min(p.b, b), run: { ...(p.run ?? {}), ...patch } });
    if (p.b > b) parts.push({ a: b, b: p.b, run: p.run });
    return parts;
  });
  return normalizeRuns(pieces.map((p) => ({ start: p.a, end: p.b, ...(p.run ?? {}) })), length);
}

/** The style in effect at every character of [a, b), or null where characters differ; the layer's own style counts. */
export function styleOver(n: DNode, runs: readonly TextRun[], a: number, b: number) {
  const eff = segments(runs, a, Math.max(b, a + 1)).map((p) => ({
    weight: p.run?.fontWeight ?? n.fontWeight ?? 400, italic: p.run?.italic ?? !!n.italic, underline: !!p.run?.underline,
    strike: !!p.run?.strike, color: p.run?.color ?? n.fill?.color ?? '#000000', href: p.run?.href ?? '',
  }));
  const all = <T,>(f: (e: typeof eff[0]) => T) => (eff.every((e) => f(e) === f(eff[0])) ? f(eff[0]) : null);
  return { bold: eff.every((e) => e.weight >= 600), italic: eff.every((e) => e.italic), underline: eff.every((e) => e.underline), strike: eff.every((e) => e.strike), color: all((e) => e.color), href: all((e) => e.href) };
}

/**
 * Moves runs through an edit from `before` to `after` (the changed stretch found from the common start and end). Typed text
 * takes the style of the character before it; deleted text takes its runs with it.
 */
export function shiftRuns(runs: readonly TextRun[] | undefined, before: string, after: string): TextRun[] {
  if (!runs?.length || before === after) return normalizeRuns(runs, after.length);
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const oldEnd = before.length - s, ins = after.length - s - p, delta = after.length - before.length;
  const map = (x: number) => (x < p ? x : x >= oldEnd ? x + delta : p + ins);
  return normalizeRuns(runs.map((r) => ({ ...r, start: map(r.start), end: map(r.end) })), after.length);
}

/** The runs a text layer shows (inside its text). */
export function runsOf(n: DNode): TextRun[] {
  return Array.isArray(n.runs) && n.runs.length ? normalizeRuns(n.runs as TextRun[], (n.text ?? '').length) : [];
}

/** The CSS a run adds to its layer's. */
export function runCss(n: DNode, r: RunStyle): Record<string, string> {
  const css: Record<string, string> = {};
  if (r.fontWeight !== undefined && r.fontWeight !== (n.fontWeight ?? 400)) css['font-weight'] = String(r.fontWeight);
  if (r.italic !== undefined && r.italic !== !!n.italic) css['font-style'] = r.italic ? 'italic' : 'normal';
  const deco = [r.underline && 'underline', r.strike && 'line-through'].filter(Boolean).join(' ');
  // A link looks as it's styled (no browser underline or blue unless the run says so).
  if (deco || r.href) css['text-decoration'] = deco || 'none';
  if (r.color) css.color = r.color;
  if (r.href && !r.color) css.color = 'inherit';
  return css;
}
