// Smart animate: between two frames, layers with the same name (at the same place in the layer tree) move, resize, fade and
// change colour from how they look in the first frame to the second; the rest fade in or out.
import type { Box } from './layout';
import type { DNode } from './model';

const lerp = (a: number, b: number, e: number) => a + (b - a) * e;

function hex(c: string) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [v >> 16, (v >> 8) & 255, v & 255, m[2] ? parseInt(m[2], 16) : 255];
}
/** A colour part way from one to the other (#rrggbb or #rrggbbaa). */
export function mixColor(a: string, b: string, e: number): string {
  const x = hex(a), y = hex(b);
  if (!x || !y) return e < 0.5 ? a : b;
  const c = x.map((v, i) => Math.round(lerp(v, y[i], e)));
  return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('') + (c[3] < 255 ? c[3].toString(16).padStart(2, '0') : '');
}

/** Each layer's key: the names from the frame down, with a count for siblings of the same name. */
function keys(root: Box) {
  const out = new Map<string, Box>();
  const walk = (b: Box, key: string) => {
    out.set(key, b);
    const seen = new Map<string, number>();
    for (const c of b.children) {
      const name = `${c.node.type}:${c.node.name ?? ''}`;
      const i = seen.get(name) ?? 0;
      seen.set(name, i + 1);
      walk(c, `${key}/${name}#${i}`);
    }
  };
  walk(root, '');
  return out;
}

/** A copy of a box and everything in it, moved by (dx, dy). */
export function shifted(b: Box, dx: number, dy: number, node?: DNode): Box {
  return {
    ...b, x: b.x + dx, y: b.y + dy, node: node ?? b.node,
    lines: b.lines?.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy })),
    children: b.children.map((c) => shifted(c, dx, dy)),
  };
}

function faded(n: DNode, k: number): DNode { return { ...n, opacity: (n.opacity ?? 1) * k }; }

/**
 * The second frame (`to`) drawn `e` of the way (0…1) from how the same layers look in the first (`from`). Both are laid
 * out boxes; the result is laid out where `to` is.
 */
export function smartFrame(from: Box, to: Box, e: number): Box {
  const fk = keys(from);
  const ox = to.x - from.x, oy = to.y - from.y;   // from the first frame's place to the second's
  const build = (t: Box, key: string, pdx: number, pdy: number, fading: boolean): Box => {
    const f = fk.get(key);
    const match = f && f.node.type === t.node.type ? f : null;
    let dx = pdx, dy = pdy, w = t.w, h = t.h;
    let node = t.node;
    if (match) {
      const x = lerp(match.x + ox, t.x, e), y = lerp(match.y + oy, t.y, e);
      dx = x - t.x; dy = y - t.y;
      w = lerp(match.w, t.w, e); h = lerp(match.h, t.h, e);
      node = { ...t.node, opacity: lerp(match.node.opacity ?? 1, t.node.opacity ?? 1, e) };
      const fc = match.node.fill, tc = t.node.fill;
      if (fc && tc && !fc.gradient && !tc.gradient) node.fill = { ...tc, color: mixColor(fc.color, tc.color, e), opacity: lerp(fc.opacity ?? 1, tc.opacity ?? 1, e) };
      if (match.node.radius !== undefined || t.node.radius !== undefined) node.radius = lerp(match.node.radius ?? 0, t.node.radius ?? 0, e);
      if (match.node.type === 'vector' && match.node.path !== t.node.path) node = e < 0.5 ? { ...node, path: match.node.path, vw: match.node.vw, vh: match.node.vh } : node;
    } else if (!fading) node = faded(t.node, e);
    const seen = new Map<string, number>();
    const kids = t.children.map((c) => {
      const name = `${c.node.type}:${c.node.name ?? ''}`;
      const i = seen.get(name) ?? 0;
      seen.set(name, i + 1);
      return build(c, `${key}/${name}#${i}`, dx, dy, fading || !match);
    });
    const out: Box = { ...t, x: t.x + dx, y: t.y + dy, w, h, node, lines: t.lines?.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy })), children: kids };
    // Layers only in the first frame fade out where they were, moving with their parent.
    if (match) {
      const kept = new Set<string>();
      const s2 = new Map<string, number>();
      for (const c of t.children) { const name = `${c.node.type}:${c.node.name ?? ''}`; const i = s2.get(name) ?? 0; s2.set(name, i + 1); kept.add(`${name}#${i}`); }
      const s3 = new Map<string, number>();
      for (const c of match.children) {
        const name = `${c.node.type}:${c.node.name ?? ''}`;
        const i = s3.get(name) ?? 0;
        s3.set(name, i + 1);
        if (kept.has(`${name}#${i}`) || e >= 1) continue;
        const gone = shifted(c, out.x - match.x, out.y - match.y);
        out.children.push({ ...gone, node: faded(gone.node, 1 - e) });
      }
    }
    return out;
  };
  return build(to, '', 0, 0, false);
}
