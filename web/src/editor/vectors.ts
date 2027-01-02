// Vector editing in the editor: drawing with the pen, editing a vector's points, combining shapes, turning shapes into
// vectors and bringing SVG in. State lives on the controller (ctl.pen, ctl.pathEdit); these functions change it and the file.
import polygonClipping, { Geom, MultiPolygon, Pair, Polygon } from 'polygon-clipping';
import type { Box } from '../doc/layout';
import { between } from '../doc/fractional';
import { DNode, newId, Op } from '../doc/model';
import {
  Anchor, flatten, fromAnchors, fromRings, Matrix, normalize, parsePath, Pt, Seg, segsOf, SubPath, toAnchors, transformSegs,
} from '../doc/path';
import type { EditorCtl } from './controller';

export interface PenState { parent: string; anchors: Anchor[]; dragging: boolean; hover: Pt | null }
export type PointPart = 'anchor' | 'in' | 'out';
export interface PathEdit { id: string; subs: SubPath[]; sel: { s: number; i: number } | null; drag: { s: number; i: number; part: PointPart; moved: boolean } | null }

const SHAPES = new Set(['rect', 'ellipse', 'vector']);
export const isShape = (n: DNode | undefined) => !!n && SHAPES.has(n.type);

// ------------------------------------------------------------------------------------------------ geometry of layers
/** A shape layer's outline in page coordinates. */
export function outlineOf(b: Box): Seg[] {
  const n = b.node;
  if (n.type === 'vector') {
    const vw = n.vw || b.w || 1, vh = n.vh || b.h || 1;
    return transformSegs(segsOf(n.path), [b.w / vw, 0, 0, b.h / vh, b.x, b.y]);
  }
  if (n.type === 'ellipse') {
    const rx = b.w / 2, ry = b.h / 2, cx = b.x + rx, cy = b.y + ry, k = 0.5522847498;
    return [
      { t: 'M', x: cx + rx, y: cy },
      { t: 'C', x1: cx + rx, y1: cy + k * ry, x2: cx + k * rx, y2: cy + ry, x: cx, y: cy + ry },
      { t: 'C', x1: cx - k * rx, y1: cy + ry, x2: cx - rx, y2: cy + k * ry, x: cx - rx, y: cy },
      { t: 'C', x1: cx - rx, y1: cy - k * ry, x2: cx - k * rx, y2: cy - ry, x: cx, y: cy - ry },
      { t: 'C', x1: cx + k * rx, y1: cy - ry, x2: cx + rx, y2: cy - k * ry, x: cx + rx, y: cy },
      { t: 'Z' },
    ];
  }
  const r = Math.max(0, Math.min(n.radius ?? 0, b.w / 2, b.h / 2)), k = 0.5522847498 * r;
  const { x, y, w, h } = b;
  if (!r) return [{ t: 'M', x, y }, { t: 'L', x: x + w, y }, { t: 'L', x: x + w, y: y + h }, { t: 'L', x, y: y + h }, { t: 'Z' }];
  return [
    { t: 'M', x: x + r, y }, { t: 'L', x: x + w - r, y },
    { t: 'C', x1: x + w - r + k, y1: y, x2: x + w, y2: y + r - k, x: x + w, y: y + r }, { t: 'L', x: x + w, y: y + h - r },
    { t: 'C', x1: x + w, y1: y + h - r + k, x2: x + w - r + k, y2: y + h, x: x + w - r, y: y + h }, { t: 'L', x: x + r, y: y + h },
    { t: 'C', x1: x + r - k, y1: y + h, x2: x, y2: y + h - r + k, x, y: y + h - r }, { t: 'L', x, y: y + r },
    { t: 'C', x1: x, y1: y + r - k, x2: x + r - k, y2: y, x: x + r, y }, { t: 'Z' },
  ];
}

/** Props for a vector layer drawn along these page-coordinate segments, inside a parent at `origin`. */
export function vectorProps(segs: Seg[], origin: Pt): Partial<DNode> | null {
  const v = normalize(transformSegs(segs, [1, 0, 0, 1, -origin.x, -origin.y]));
  if (!v) return null;
  const r = (n: number) => Math.round(n * 100) / 100;
  return { path: v.path, x: r(v.x), y: r(v.y), w: r(v.w), h: r(v.h), vw: r(v.w), vh: r(v.h) };
}

// ------------------------------------------------------------------------------------------------ the pen
export function penDown(ctl: EditorCtl, p: Pt, screenTol: number) {
  if (!ctl.pen) {
    ctl.pen = { parent: ctl.containerAt(p.x, p.y)?.id ?? ctl.pageId, anchors: [{ x: p.x, y: p.y }], dragging: true, hover: null };
    return;
  }
  const a = ctl.pen.anchors;
  const first = a[0];
  if (a.length >= 2 && Math.hypot(first.x - p.x, first.y - p.y) * ctl.camera.zoom <= screenTol) { penFinish(ctl, true); return; }
  a.push({ x: p.x, y: p.y });
  ctl.pen.dragging = true;
}

/** Dragging after a click pulls out that point's handles (symmetric), making the path curve through it. */
export function penDrag(ctl: EditorCtl, p: Pt) {
  const pen = ctl.pen;
  if (!pen) return;
  if (!pen.dragging) { pen.hover = p; return; }
  const a = pen.anchors[pen.anchors.length - 1];
  if (Math.hypot(p.x - a.x, p.y - a.y) < 1) return;
  a.out = { x: p.x, y: p.y };
  a.in = { x: 2 * a.x - p.x, y: 2 * a.y - p.y };
}

export function penUp(ctl: EditorCtl) { if (ctl.pen) ctl.pen.dragging = false; }

/** Ends the pen: a vector layer from the points (closed when asked), or nothing if there's too little. */
export function penFinish(ctl: EditorCtl, closed = false) {
  const pen = ctl.pen;
  ctl.pen = null;
  if (!pen || pen.anchors.length < 2) { ctl.redraw(); ctl.emit(); return; }
  const segs = fromAnchors([{ closed, anchors: pen.anchors }]);
  const props = vectorProps(segs, ctl.parentOrigin(pen.parent));
  if (!props) return;
  const id = newId();
  const node: DNode = {
    id, type: 'vector', parent: pen.parent, key: ctl.endKey(pen.parent), name: ctl.nameFor('vector'), ...props,
    stroke: { color: '#1e1e1e', width: 2 }, strokeCap: 'round', strokeJoin: 'round', ...(closed ? { fill: { color: '#d9d9d9' } } : {}),
  };
  if (ctl.change([{ op: 'create', node }])) ctl.select([id]);
  ctl.setTool('select');
}

// ------------------------------------------------------------------------------------------------ editing points
export function startPathEdit(ctl: EditorCtl, id: string) {
  const b = ctl.box(id);
  if (!b || !b.real || !ctl.canEdit) return false;
  if (b.node.type !== 'vector') {
    if (!isShape(b.node)) return false;
    id = convertToVector(ctl, [id])[0];
  }
  const nb = ctl.box(id);
  if (!nb || nb.node.type !== 'vector') return false;
  ctl.pathEdit = { id, subs: toAnchors(outlineOf(nb)), sel: null, drag: null };
  ctl.select([id]);
  ctl.emit();
  ctl.redraw();
  return true;
}

export function endPathEdit(ctl: EditorCtl) {
  if (!ctl.pathEdit) return;
  ctl.pathEdit = null;
  ctl.emit();
  ctl.redraw();
}

/** What's under the pointer while editing points: a handle of the chosen point first, then any point. */
export function pointAt(ctl: EditorCtl, sx: number, sy: number): { s: number; i: number; part: PointPart } | null {
  const e = ctl.pathEdit;
  if (!e) return null;
  const near = (p: Pt | undefined) => { if (!p) return false; const q = ctl.toScreen(p.x, p.y); return Math.hypot(q.x - sx, q.y - sy) <= 6; };
  if (e.sel) {
    const a = e.subs[e.sel.s]?.anchors[e.sel.i];
    if (a && near(a.in)) return { ...e.sel, part: 'in' };
    if (a && near(a.out)) return { ...e.sel, part: 'out' };
  }
  for (let s = 0; s < e.subs.length; s++) for (let i = 0; i < e.subs[s].anchors.length; i++) if (near(e.subs[s].anchors[i])) return { s, i, part: 'anchor' };
  return null;
}

/** Moves a point (with its handles) or one handle (the other follows, mirrored, unless Alt is held). */
export function movePoint(ctl: EditorCtl, p: Pt, alt: boolean) {
  const e = ctl.pathEdit;
  if (!e?.drag) return;
  const a = e.subs[e.drag.s].anchors[e.drag.i];
  if (e.drag.part === 'anchor') {
    if (alt && !e.drag.moved) { a.in = undefined; a.out = undefined; e.drag.part = 'out'; }
    else {
      const dx = p.x - a.x, dy = p.y - a.y;
      a.x = p.x; a.y = p.y;
      if (a.in) a.in = { x: a.in.x + dx, y: a.in.y + dy };
      if (a.out) a.out = { x: a.out.x + dx, y: a.out.y + dy };
    }
  }
  if (e.drag.part !== 'anchor') {
    const own = e.drag.part, other = own === 'in' ? 'out' : 'in';
    a[own] = { x: p.x, y: p.y };
    if (!alt || !a[other]) a[other] = { x: 2 * a.x - p.x, y: 2 * a.y - p.y };
  }
  e.drag.moved = true;
  savePath(ctl);
}

/** A point with handles becomes a corner; a corner gets handles along its neighbours' direction. */
export function togglePoint(ctl: EditorCtl, s: number, i: number) {
  const e = ctl.pathEdit;
  const sub = e?.subs[s];
  const a = sub?.anchors[i];
  if (!e || !sub || !a) return;
  if (a.in || a.out) { a.in = undefined; a.out = undefined; }
  else {
    const n = sub.anchors.length;
    const prev = sub.anchors[(i - 1 + n) % n], next = sub.anchors[(i + 1) % n];
    const dx = (next.x - prev.x) / 4, dy = (next.y - prev.y) / 4;
    a.in = { x: a.x - dx, y: a.y - dy };
    a.out = { x: a.x + dx, y: a.y + dy };
  }
  savePath(ctl);
}

export function deletePoint(ctl: EditorCtl) {
  const e = ctl.pathEdit;
  if (!e?.sel) return;
  const sub = e.subs[e.sel.s];
  sub.anchors.splice(e.sel.i, 1);
  if (sub.anchors.length < 2) e.subs.splice(e.sel.s, 1);
  e.sel = null;
  if (!e.subs.length) { const id = e.id; endPathEdit(ctl); ctl.change([{ op: 'delete', id }]); return; }
  savePath(ctl);
}

/** Writes the edited points back to the layer (its box follows the path). */
export function savePath(ctl: EditorCtl) {
  const e = ctl.pathEdit;
  if (!e) return;
  const n = ctl.store.get(e.id);
  if (!n) { endPathEdit(ctl); return; }
  const props = vectorProps(fromAnchors(e.subs), ctl.parentOrigin(n.parent!));
  if (props) ctl.store.change([{ op: 'set', id: e.id, props }]);
  ctl.redraw();
}

// ------------------------------------------------------------------------------------------------ shapes → vectors, combining
/** Rectangles and ellipses become vectors with the same outline (curves kept). */
export function convertToVector(ctl: EditorCtl, ids: string[]): string[] {
  // A layer's type can't change in place: a vector with the same look and place replaces it.
  const ops: Op[] = [];
  const made: string[] = [];
  for (const id of ids) {
    const b = ctl.box(id);
    if (!b?.real || (b.node.type !== 'rect' && b.node.type !== 'ellipse')) { made.push(id); continue; }
    const props = vectorProps(outlineOf(b), ctl.parentOrigin(b.node.parent!));
    if (!props) { made.push(id); continue; }
    const n = ctl.store.get(id)!;
    const node = { ...n, ...props, id: newId(), type: 'vector' } as DNode;
    delete node.radius;
    ops.push({ op: 'delete', id }, { op: 'create', node });
    made.push(node.id);
  }
  if (!ops.length || !ctl.change(ops)) return ids;
  if (ctl.pathEdit && ids.includes(ctl.pathEdit.id)) ctl.pathEdit.id = made[ids.indexOf(ctl.pathEdit.id)];
  ctl.select(made);
  return made;
}

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';
export const BOOLEAN_LABELS: Record<BooleanOp, string> = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };

function geomOf(b: Box): MultiPolygon {
  const rings = flatten(outlineOf(b), 0.2).map((r) => {
    const ring: Pair[] = r.map((p) => [p.x, p.y]);
    ring.push(ring[0]);
    return ring;
  });
  if (!rings.length) return [];
  // Each ring on its own; even-odd paths make holes where rings overlap, non-zero ones are treated as filled (union).
  const polys: Polygon[] = rings.map((r) => [r]);
  const evenodd = b.node.type === 'vector' && b.node.fillRule === 'evenodd';
  return evenodd ? polygonClipping.xor(polys[0], ...polys.slice(1)) : polygonClipping.union(polys[0], ...polys.slice(1));
}

/**
 * Combines selected shapes into one vector, in the bottom shape's place and with its look. Subtract takes the shapes above
 * away from the bottom one. Curves become many short lines (accurate to a fifth of a pixel).
 */
export function combine(ctl: EditorCtl, op: BooleanOp): string | null {
  const ids = ctl.topSelection().filter((id) => isShape(ctl.store.get(id)));
  if (ids.length < 2) { ctl.toast('Select two or more shapes (rectangles, ellipses or vectors) to combine.'); return null; }
  const parent = ctl.store.get(ids[0])!.parent!;
  if (ids.some((id) => ctl.store.get(id)!.parent !== parent)) { ctl.toast('The shapes to combine need to be in the same frame.'); return null; }
  const ordered = ctl.store.children(parent).filter((n) => ids.includes(n.id));
  const boxes = ordered.map((n) => ctl.box(n.id)!).filter(Boolean);
  const geoms = boxes.map(geomOf);
  const [first, ...rest] = geoms as [Geom, ...Geom[]];
  const result = op === 'union' ? polygonClipping.union(first, ...rest)
    : op === 'subtract' ? polygonClipping.difference(first, ...rest)
    : op === 'intersect' ? polygonClipping.intersection(first, ...rest)
    : polygonClipping.xor(first, ...rest);
  const rings = result.flatMap((poly) => poly.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y }))));
  const bottom = ordered[0];
  const ops: Op[] = ordered.map((n) => ({ op: 'delete', id: n.id }));
  let id: string | null = null;
  const props = rings.length ? vectorProps(fromRings(rings), ctl.parentOrigin(parent)) : null;
  if (props) {
    id = newId();
    const { id: _i, type: _t, radius: _r, path: _p, vw: _w, vh: _h, ...look } = bottom;
    ops.push({ op: 'create', node: { ...look, id, type: 'vector', parent, key: bottom.key!, name: BOOLEAN_LABELS[op], ...props, fillRule: 'evenodd' } as DNode });
  }
  if (!ctl.change(ops)) return null;
  ctl.select(id ? [id] : []);
  if (!id) ctl.toast('Nothing is left after that (the shapes don\'t overlap).');
  return id;
}

// ------------------------------------------------------------------------------------------------ SVG in
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'title', 'desc', 'defs', 'symbol', 'use']);
const GEOMETRY = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

/** An SVG shape element's outline as path data in its own coordinates. */
function elementPath(el: Element): string | null {
  const a = (k: string) => parseFloat(el.getAttribute(k) ?? '0') || 0;
  switch (el.tagName.toLowerCase()) {
    case 'path': return el.getAttribute('d');
    case 'rect': {
      const x = a('x'), y = a('y'), w = a('width'), h = a('height');
      if (w <= 0 || h <= 0) return null;
      let rx = el.hasAttribute('rx') ? a('rx') : a('ry'), ry = el.hasAttribute('ry') ? a('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case 'circle': case 'ellipse': {
      const cx = a('cx'), cy = a('cy');
      const rx = el.tagName.toLowerCase() === 'circle' ? a('r') : a('rx'), ry = el.tagName.toLowerCase() === 'circle' ? a('r') : a('ry');
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`;
    }
    case 'line': return `M${a('x1')} ${a('y1')}L${a('x2')} ${a('y2')}`;
    case 'polyline': case 'polygon': {
      const nums = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number).filter((n) => !Number.isNaN(n));
      if (nums.length < 4) return null;
      let d = `M${nums[0]} ${nums[1]}`;
      for (let i = 2; i + 1 < nums.length; i += 2) d += `L${nums[i]} ${nums[i + 1]}`;
      return el.tagName.toLowerCase() === 'polygon' ? d + 'Z' : d;
    }
  }
  return null;
}

function colour(css: string): { color: string; opacity?: number } | null {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(css.trim());
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
  if (alpha <= 0.001) return null;
  const hex = '#' + [m[1], m[2], m[3]].map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('');
  return alpha < 0.999 ? { color: hex, opacity: Math.round(alpha * 1000) / 1000 } : { color: hex };
}

/**
 * SVG markup → vector layers at a point on the page (in a frame named after it when there's more than one shape). The markup
 * is cleaned first (only shape elements, no scripts, event handlers or links) and measured in an invisible copy.
 */
export function importSvg(ctl: EditorCtl, markup: string, at: Pt, name = 'SVG'): string | null {
  if (!ctl.canEdit) return null;
  if (markup.length > 5_000_000) { ctl.toast('That SVG is too big (over 5 MB).'); return null; }
  // Event handlers go before parsing: the browser looks at an SVG's onload as soon as it's parsed, even off the page.
  // (XML attribute names can't be escaped, so matching them in the text is reliable; the page's CSP blocks them anyway.)
  const safe = markup.replace(/\s[a-z:_-]*on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' ');
  const doc = new DOMParser().parseFromString(safe, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) { ctl.toast("That isn't an SVG Atelier can read."); return null; }
  // Clean: shapes and groups only; no event handlers, links, styles sheets or foreign content.
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (!SVG_TAGS.has(el.tagName.toLowerCase())) { el.remove(); continue; }
  }
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const k = attr.name.toLowerCase();
      if (k.startsWith('on') || k === 'href' || k === 'xlink:href' || k === 'style' && /url\(|expression/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  }
  for (const u of Array.from(root.querySelectorAll('use, symbol, defs'))) u.remove();
  const vb = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const width = parseFloat(root.getAttribute('width') ?? '') || vb[2] || 100, height = parseFloat(root.getAttribute('height') ?? '') || vb[3] || 100;
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;opacity:0;pointer-events:none;';
  host.appendChild(document.importNode(root, true));
  document.body.appendChild(host);
  try {
    const live = host.firstElementChild as SVGSVGElement;
    // Shapes are measured in the SVG's drawn size (its width and height), which includes any viewBox scaling.
    const rect = live.getBoundingClientRect();
    const inv = new DOMMatrix().translate(-rect.left, -rect.top);
    const shapes: { segs: Seg[]; props: Partial<DNode> }[] = [];
    for (const el of Array.from(live.querySelectorAll('*'))) {
      if (!GEOMETRY.has(el.tagName.toLowerCase())) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const d = elementPath(el);
      if (!d) continue;
      let segs: Seg[];
      try { segs = parsePath(d); } catch { continue; }
      const ctm = (el as SVGGraphicsElement).getScreenCTM();
      if (!ctm) continue;
      const m = inv.multiply(ctm);
      segs = transformSegs(segs, [m.a, m.b, m.c, m.d, m.e, m.f] as Matrix);
      const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
      const props: Partial<DNode> = {};
      const fill = cs.fill === 'none' ? null : colour(cs.fill) ?? (cs.fill.startsWith('url(') ? { color: '#888888' } : null);
      const fo = parseFloat(cs.fillOpacity || '1'), op = parseFloat(cs.opacity || '1');
      if (fill) props.fill = fo < 1 ? { ...fill, opacity: Math.round((fill.opacity ?? 1) * fo * 1000) / 1000 } : fill;
      const stroke = cs.stroke === 'none' ? null : colour(cs.stroke);
      const sw = parseFloat(cs.strokeWidth || '1') * scale;
      if (stroke && sw > 0) props.stroke = { color: stroke.color, width: Math.round(sw * 100) / 100 };
      if (cs.strokeLinecap && cs.strokeLinecap !== 'butt') props.strokeCap = cs.strokeLinecap as DNode['strokeCap'];
      if (cs.strokeLinejoin && cs.strokeLinejoin !== 'miter') props.strokeJoin = (cs.strokeLinejoin === 'round' ? 'round' : 'bevel');
      if (cs.fillRule === 'evenodd') props.fillRule = 'evenodd';
      if (op < 1) props.opacity = op;
      if (!props.fill && !props.stroke) continue;
      shapes.push({ segs, props });
      if (shapes.length > 2000) break;
    }
    if (!shapes.length) { ctl.toast('That SVG has no shapes Atelier can use.'); return null; }
    const parent = ctl.containerAt(at.x, at.y)?.id ?? ctl.pageId;
    const origin = ctl.parentOrigin(parent);
    const ops: Op[] = [];
    const many = shapes.length > 1;
    let container = parent, top = '', key: string | null = ctl.store.children(parent).at(-1)?.key ?? null;
    if (many) {
      // In a frame the size of the SVG, placed at the point; the shapes keep their places inside it.
      top = newId();
      key = between(key, null);
      ops.push({ op: 'create', node: { id: top, type: 'frame', parent, key, name, x: Math.round(at.x - origin.x), y: Math.round(at.y - origin.y), w: Math.round(width * 100) / 100, h: Math.round(height * 100) / 100 } });
      container = top;
      key = null;
    }
    for (const sh of shapes) {
      const vp = many ? vectorProps(sh.segs, { x: 0, y: 0 }) : vectorProps(transformSegs(sh.segs, [1, 0, 0, 1, at.x, at.y]), origin);
      if (!vp) continue;
      const id = newId();
      key = between(key, null);
      ops.push({ op: 'create', node: { id, type: 'vector', parent: container, key, name: many ? 'Vector' : name, ...vp, ...sh.props } as DNode });
      if (!top) top = id;
    }
    if (!ctl.change(ops)) return null;
    ctl.select([top]);
    return top;
  } finally { host.remove(); }
}

