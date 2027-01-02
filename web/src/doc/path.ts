// Vector paths: SVG path data read into absolute segments (moves, lines, cubic curves, closes), drawn, measured, transformed,
// flattened into polygons for combining, and edited as anchors with handles. Vector layers store their path as SVG path data
// in their own coordinates (0…vw × 0…vh), drawn stretched to the layer's size.

export type Seg =
  | { t: 'M'; x: number; y: number }
  | { t: 'L'; x: number; y: number }
  | { t: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { t: 'Z' };

export interface Pt { x: number; y: number }
export type Matrix = [number, number, number, number, number, number];   // a b c d e f, as in SVG/DOMMatrix

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
export const PATH_CHARS = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;

/** Reads SVG path data into absolute M/L/C/Z segments (H, V, S, Q, T and arcs are converted). Throws on bad data. */
export function parsePath(d: string): Seg[] {
  if (!PATH_CHARS.test(d)) throw new Error('Path data has characters it can\'t have.');
  const out: Seg[] = [];
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0;
  let lastC: Pt | null = null, lastQ: Pt | null = null;
  const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  const num = (): number => {
    skip();
    NUM.lastIndex = i;
    const m = NUM.exec(d);
    if (!m) throw new Error(`A number was expected at ${i}.`);
    i = NUM.lastIndex;
    return parseFloat(m[0]);
  };
  const flag = (): number => { skip(); const c = d[i++]; if (c !== '0' && c !== '1') throw new Error('An arc flag is 0 or 1.'); return +c; };
  while (true) {
    skip();
    if (i >= d.length) break;
    if (/[A-Za-z]/.test(d[i])) cmd = d[i++];
    else if (!cmd) throw new Error('Path data starts with a command.');
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    switch (C) {
      case 'M': { cx = ox + num(); cy = oy + num(); sx = cx; sy = cy; out.push({ t: 'M', x: cx, y: cy }); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; break; }
      case 'L': { cx = ox + num(); cy = oy + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break; }
      case 'H': { cx = ox + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break; }
      case 'V': { cy = oy + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break; }
      case 'C': {
        const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(); cx = ox + num(); cy = oy + num();
        out.push({ t: 'C', x1, y1, x2, y2, x: cx, y: cy }); lastC = { x: x2, y: y2 }; lastQ = null; break;
      }
      case 'S': {
        const x1 = lastC ? 2 * cx - lastC.x : cx, y1 = lastC ? 2 * cy - lastC.y : cy;
        const x2 = ox + num(), y2 = oy + num(); cx = ox + num(); cy = oy + num();
        out.push({ t: 'C', x1, y1, x2, y2, x: cx, y: cy }); lastC = { x: x2, y: y2 }; lastQ = null; break;
      }
      case 'Q': case 'T': {
        let qx: number, qy: number;
        if (C === 'Q') { qx = ox + num(); qy = oy + num(); } else { qx = lastQ ? 2 * cx - lastQ.x : cx; qy = lastQ ? 2 * cy - lastQ.y : cy; }
        const x = ox + num(), y = oy + num();
        out.push({ t: 'C', x1: cx + (2 / 3) * (qx - cx), y1: cy + (2 / 3) * (qy - cy), x2: x + (2 / 3) * (qx - x), y2: y + (2 / 3) * (qy - y), x, y });
        cx = x; cy = y; lastQ = { x: qx, y: qy }; lastC = null; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag();
        const x = ox + num(), y = oy + num();
        out.push(...arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y));
        cx = x; cy = y; lastC = lastQ = null; break;
      }
      case 'Z': { out.push({ t: 'Z' }); cx = sx; cy = sy; lastC = lastQ = null; cmd = ''; break; }
      default: throw new Error(`Unknown path command ${cmd}.`);
    }
    if (out.length > 200_000) throw new Error('The path is too long.');
  }
  return out;
}

/** An SVG arc as cubic curves (at most 90° each), per the SVG spec's endpoint-to-centre conversion. */
function arcToCubics(x1: number, y1: number, rx: number, ry: number, rotDeg: number, large: number, sweep: number, x2: number, y2: number): Seg[] {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [{ t: 'L', x: x2, y: y2 }];
  const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const co = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9);
  const out: Seg[] = [];
  const step = dt / n, k = (4 / 3) * Math.tan(step / 4);
  const at = (t: number) => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
  const d = (t: number) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
  for (let j = 0; j < n; j++) {
    const a = t1 + j * step, b = a + step;
    const p0 = at(a), p1 = at(b), d0 = d(a), d1 = d(b);
    out.push({ t: 'C', x1: p0.x + k * d0.x, y1: p0.y + k * d0.y, x2: p1.x - k * d1.x, y2: p1.y - k * d1.y, x: j === n - 1 ? x2 : p1.x, y: j === n - 1 ? y2 : p1.y });
  }
  return out;
}

const f = (v: number) => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? '0' : String(r); };

/** Segments as compact SVG path data. */
export function toPathData(segs: Seg[]): string {
  return segs.map((s) => (s.t === 'Z' ? 'Z' : s.t === 'C' ? `C${f(s.x1)} ${f(s.y1)} ${f(s.x2)} ${f(s.y2)} ${f(s.x)} ${f(s.y)}` : `${s.t}${f(s.x)} ${f(s.y)}`)).join('');
}

export function transformSegs(segs: Seg[], [a, b, c, d, e, g]: Matrix): Seg[] {
  const p = (x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + g });
  return segs.map((s) => {
    if (s.t === 'Z') return s;
    if (s.t === 'C') { const p1 = p(s.x1, s.y1), p2 = p(s.x2, s.y2), q = p(s.x, s.y); return { t: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: q.x, y: q.y }; }
    const q = p(s.x, s.y);
    return { t: s.t, x: q.x, y: q.y };
  });
}

export const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/** The tight bounding box (curve extremes included), or null for an empty path. */
export function pathBounds(segs: Seg[]): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  let cx = 0, cy = 0, sx = 0, sy = 0;
  for (const s of segs) {
    if (s.t === 'Z') { cx = sx; cy = sy; continue; }
    if (s.t === 'M') { sx = s.x; sy = s.y; }
    if (s.t === 'C') {
      for (const [p0, p1, p2, p3, isX] of [[cx, s.x1, s.x2, s.x, true], [cy, s.y1, s.y2, s.y, false]] as const) {
        for (const t of extremes(p0, p1, p2, p3)) {
          const v = bez(p0, p1, p2, p3, t);
          const other = isX ? bez(cy, s.y1, s.y2, s.y, t) : bez(cx, s.x1, s.x2, s.x, t);
          if (isX) add(v, other); else add(other, v);
        }
      }
    }
    add(s.x, s.y);
    cx = s.x; cy = s.y;
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const bez = (p0: number, p1: number, p2: number, p3: number, t: number) => { const u = 1 - t; return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3; };
function extremes(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) ts.push(-c / b); }
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) { const s = Math.sqrt(disc); ts.push((-b + s) / (2 * a), (-b - s) / (2 * a)); }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

/** Traces the path on a canvas, placed at (x, y) and scaled (sx, sy). */
export function tracePath(ctx: CanvasRenderingContext2D | Path2D, segs: Seg[], x: number, y: number, sx: number, sy: number) {
  for (const s of segs) {
    if (s.t === 'M') ctx.moveTo(x + s.x * sx, y + s.y * sy);
    else if (s.t === 'L') ctx.lineTo(x + s.x * sx, y + s.y * sy);
    else if (s.t === 'C') ctx.bezierCurveTo(x + s.x1 * sx, y + s.y1 * sy, x + s.x2 * sx, y + s.y2 * sy, x + s.x * sx, y + s.y * sy);
    else ctx.closePath();
  }
}

const cache = new Map<string, Seg[]>();
/** Parsed segments for path data (cached; bad data draws nothing). */
export function segsOf(d: string | undefined): Seg[] {
  if (!d) return [];
  let s = cache.get(d);
  if (!s) {
    try { s = parsePath(d); } catch { s = []; }
    if (cache.size > 2000) cache.clear();
    cache.set(d, s);
  }
  return s;
}

/** Polygons (one ring per subpath) approximating the path, for combining shapes. */
export function flatten(segs: Seg[], tolerance = 0.25): Pt[][] {
  const rings: Pt[][] = [];
  let ring: Pt[] = [];
  let cx = 0, cy = 0;
  const close = () => { if (ring.length > 2) rings.push(ring); ring = []; };
  for (const s of segs) {
    if (s.t === 'M') { close(); ring.push({ x: s.x, y: s.y }); cx = s.x; cy = s.y; }
    else if (s.t === 'L') { ring.push({ x: s.x, y: s.y }); cx = s.x; cy = s.y; }
    else if (s.t === 'C') {
      const len = Math.hypot(s.x1 - cx, s.y1 - cy) + Math.hypot(s.x2 - s.x1, s.y2 - s.y1) + Math.hypot(s.x - s.x2, s.y - s.y2);
      const n = Math.min(64, Math.max(2, Math.ceil(Math.sqrt(len / tolerance) / 2)));
      for (let k = 1; k <= n; k++) { const t = k / n; ring.push({ x: bez(cx, s.x1, s.x2, s.x, t), y: bez(cy, s.y1, s.y2, s.y, t) }); }
      cx = s.x; cy = s.y;
    } else { close(); }
  }
  close();
  return rings;
}

/** Polygons back to path data (straight segments). */
export function fromRings(rings: Pt[][]): Seg[] {
  const out: Seg[] = [];
  for (const r of rings) {
    if (r.length < 3) continue;
    out.push({ t: 'M', x: r[0].x, y: r[0].y });
    for (const p of r.slice(1)) out.push({ t: 'L', x: p.x, y: p.y });
    out.push({ t: 'Z' });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ anchors (editing)
export interface Anchor { x: number; y: number; in?: Pt; out?: Pt }
export interface SubPath { closed: boolean; anchors: Anchor[] }

/** Segments as anchors with handles, one list per subpath. */
export function toAnchors(segs: Seg[]): SubPath[] {
  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  for (const s of segs) {
    if (s.t === 'M') { cur = { closed: false, anchors: [{ x: s.x, y: s.y }] }; subs.push(cur); }
    else if (!cur) continue;
    else if (s.t === 'L') cur.anchors.push({ x: s.x, y: s.y });
    else if (s.t === 'C') {
      cur.anchors[cur.anchors.length - 1].out = { x: s.x1, y: s.y1 };
      cur.anchors.push({ x: s.x, y: s.y, in: { x: s.x2, y: s.y2 } });
    } else {
      cur.closed = true;
      // A closing curve that ends on the first point: merge that point into the first anchor.
      const a = cur.anchors;
      if (a.length > 1) {
        const last = a[a.length - 1], first = a[0];
        if (Math.abs(last.x - first.x) < 1e-6 && Math.abs(last.y - first.y) < 1e-6) { first.in = last.in; a.pop(); }
      }
      cur = null;
    }
  }
  return subs;
}

/** Anchors back to segments (a straight line where neither end has a handle). */
export function fromAnchors(subs: SubPath[]): Seg[] {
  const out: Seg[] = [];
  const seg = (a: Anchor, b: Anchor): Seg => (a.out || b.in
    ? { t: 'C', x1: a.out?.x ?? a.x, y1: a.out?.y ?? a.y, x2: b.in?.x ?? b.x, y2: b.in?.y ?? b.y, x: b.x, y: b.y }
    : { t: 'L', x: b.x, y: b.y });
  for (const s of subs) {
    if (!s.anchors.length) continue;
    out.push({ t: 'M', x: s.anchors[0].x, y: s.anchors[0].y });
    for (let i = 1; i < s.anchors.length; i++) out.push(seg(s.anchors[i - 1], s.anchors[i]));
    if (s.closed) {
      if (s.anchors.length > 1 && (s.anchors[s.anchors.length - 1].out || s.anchors[0].in)) out.push(seg(s.anchors[s.anchors.length - 1], s.anchors[0]));
      out.push({ t: 'Z' });
    }
  }
  return out;
}

/**
 * Path data for a vector layer: segments in some coordinates → moved to the layer's own box (0,0 at the path's top left) with
 * the box in those coordinates. A path with no area (a straight line) gets 1 unit so it still draws.
 */
export function normalize(segs: Seg[]): { path: string; x: number; y: number; w: number; h: number } | null {
  const b = pathBounds(segs);
  if (!b) return null;
  const w = Math.max(b.w, 1), h = Math.max(b.h, 1);
  return { path: toPathData(transformSegs(segs, [1, 0, 0, 1, -b.x, -b.y])), x: b.x, y: b.y, w, h };
}
