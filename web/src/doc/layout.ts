// Turns the node map into boxes with absolute positions and final sizes: components drawn through their instances
// (with overrides), variables resolved for the modes in effect, auto layout, and text wrapped into lines.
import { runsOf, segments, type RunStyle } from './runs';
import type { DNode, Sizing } from './model';
import { atBreakpoint, bpSets, Breakpoint, constrain } from './responsive';

/** base: the node as stored, without a breakpoint view's overrides (a DocStore showing a breakpoint gives it). */
export interface DocLike { get(id: string | undefined): DNode | undefined; children(id: string): DNode[]; base?(id: string): DNode | undefined }
export interface Measurer { width(text: string, font: string): number }
/** start: where the line begins in the layer's text (for its style runs). */
export interface TextLine { text: string; x: number; y: number; w: number; start: number }

export interface Box {
  /** The node's ID, or for a layer shown through an instance: the outermost instance's ID, "/", and the path inside it. */
  id: string;
  /** The node as drawn: component properties, overrides and variable values applied. */
  node: DNode;
  x: number; y: number; w: number; h: number;
  children: Box[];
  parent: Box | null;
  /** False for layers shown through an instance (they exist only in the component). */
  real: boolean;
  /** For layers inside an instance: the outermost instance and the override path. */
  instance?: string; path?: string;
  lines?: TextLine[]; font?: string; lineHeight?: number;
}

interface OverrideLayer { overrides: Record<string, Record<string, unknown>>; prefix: string }
/** rel: the layer's path inside the instance it's drawn through (override keys are paths like "card/title"). */
interface Item { raw: DNode; boxId: string; real: boolean; instance?: string; path?: string; rel?: string; layers: OverrideLayer[] }
interface Ctx { modes: Map<string, string>; depth: number; site?: DNode }

export const DEFAULT_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function fontOf(n: DNode) {
  return `${n.italic ? 'italic ' : ''}${n.fontWeight ?? 400} ${n.fontSize ?? 16}px ${n.fontFamily || DEFAULT_FONT}`;
}

/** A run's font: the layer's with the run's weight and slant. */
export function runFont(n: DNode, r: RunStyle) {
  return fontOf({ ...n, fontWeight: r.fontWeight ?? n.fontWeight, italic: r.italic ?? n.italic });
}

export function textSizing(n: DNode) { return n.textSize ?? 'auto-width'; }

/** A layer's sizing on one axis (text sizing follows its auto-width / auto-height setting unless it fills). */
export function sizing(n: DNode, axis: 'x' | 'y'): Sizing {
  const s = axis === 'x' ? n.sizeX : n.sizeY;
  if (s === 'fill') return 'fill';
  if (n.type === 'text') {
    const t = textSizing(n);
    if (t === 'auto-width') return 'hug';
    if (t === 'auto-height') return axis === 'y' ? 'hug' : 'fixed';
    return 'fixed';
  }
  if (s === 'hug' && !hasLayout(n)) return 'fixed';
  return s ?? 'fixed';
}

export const hasLayout = (n: DNode) => n.layout === 'row' || n.layout === 'column';
const isContainerish = (n: DNode) => n.type === 'frame' || n.type === 'component' || n.type === 'instance';

const STRUCTURAL = new Set(['id', 'type', 'parent', 'key', 'name', 'x', 'y', 'description', 'onClick', 'absolute', 'locked']);

export class Layout {
  private measureCache = new Map<string, { w: number; h: number }>();
  boxes = new Map<string, Box>();

  /** bp: lay out at a breakpoint (its overrides apply, responsive top-level frames take its width); null is the base design. */
  constructor(private doc: DocLike, private m: Measurer, private bp: Breakpoint | null = null) {}

  /** Boxes for a page's top-level layers, in drawing order. */
  page(pageId: string): Box[] {
    const page = this.doc.get(pageId);
    if (!page) return [];
    const site = this.siteOf(page);
    const ctx: Ctx = { modes: modesWith(site ? modesWith(new Map(), site) : new Map(), page), depth: 0, site };
    return this.doc.children(pageId).map((c) => {
      const item: Item = { raw: c, boxId: c.id, real: true, layers: [] };
      const r = this.resolve(item, ctx);
      const size = this.ownSize(item, r, ctx);
      return this.place(item, ctx, r.x ?? 0, r.y ?? 0, size.w, size.h, null);
    });
  }

  /** One layer laid out on its own (for exports and the present view), at its own position on the page. */
  layer(id: string): Box | null {
    const n = this.doc.get(id);
    if (!n) return null;
    const anc: DNode[] = [];
    for (let p = this.doc.get(n.parent); p; p = this.doc.get(p.parent)) anc.unshift(p);
    let modes = new Map<string, string>();
    const site = this.siteOf(anc.find((a) => a.type === 'page'));
    if (site) modes = modesWith(modes, site);
    for (const a of anc) modes = modesWith(modes, a);
    const ctx: Ctx = { modes, depth: 0, site };
    const item: Item = { raw: n, boxId: n.id, real: true, layers: [] };
    const r = this.resolve(item, ctx);
    const size = this.ownSize(item, r, ctx);
    return this.place(item, ctx, r.x ?? 0, r.y ?? 0, size.w, size.h, null);
  }

  /** The site node of a page that belongs to a site (its token overrides and default modes apply on the page). */
  siteOf(page: DNode | undefined): DNode | undefined {
    if (!page?.site) return undefined;
    return this.doc.children('root').find((n) => n.type === 'site' && n.siteKey === page.site);
  }

  /** The size a container's layers were placed for: its component's (an instance), else its own as stored. */
  private designSize(item: Item): { w: number; h: number } | null {
    const raw = item.raw.type === 'instance' ? this.doc.get(item.raw.componentId) : item.raw;
    if (!raw) return null;
    const b = this.doc.base?.(raw.id) ?? raw;
    return b.w !== undefined && b.h !== undefined ? { w: b.w, h: b.h } : null;
  }

  // ------------------------------------------------------------------ resolving
  private resolve(item: Item, ctx: Ctx): DNode {
    let n: DNode = item.raw;
    if (n.type === 'instance') {
      const comp = this.doc.get(n.componentId);
      if (comp) {
        const base: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(comp)) if (!STRUCTURAL.has(k)) base[k] = v;
        n = { ...base, ...n, vars: { ...comp.vars, ...n.vars }, modes: { ...comp.modes, ...n.modes } } as DNode;
      }
    }
    for (const layer of item.layers) {
      const o = layer.overrides[layer.prefix + (item.rel ?? item.raw.id)];
      if (o) n = { ...n, ...o, id: n.id, type: n.type } as DNode;
    }
    if (this.bp) n = atBreakpoint(n, this.bp, item.real && this.doc.get(item.raw.parent)?.type === 'page');
    if (n.vars && Object.keys(n.vars).length) n = this.applyVars(n, modesWith(ctx.modes, n), ctx.site);
    return n;
  }

  /** The value of a variable in the modes in effect (a collection's first mode unless a container chose another). */
  variableValue(varId: string, modes: Map<string, string>, site?: DNode): unknown {
    return variableValue(this.doc, varId, modes, site);
  }

  private applyVars(n: DNode, modes: Map<string, string>, site?: DNode): DNode {
    const out: DNode = { ...n };
    for (const [prop, varId] of Object.entries(n.vars ?? {})) {
      const value = this.variableValue(varId, modes, site);
      if (value === undefined) continue;
      if (prop === 'fill') out.fill = { ...(n.fill ?? {}), color: String(value), gradient: null };
      else if (prop === 'stroke') out.stroke = { width: n.stroke?.width ?? 1, ...(n.stroke ?? {}), color: String(value) };
      else if (prop === 'text') out.text = String(value);
      else if (typeof value === 'number' || !isNaN(Number(value))) out[prop] = Number(value);
    }
    return out;
  }

  private childItems(item: Item, r: DNode): Item[] {
    if (item.raw.type === 'instance') {
      const comp = this.doc.get(item.raw.componentId);
      if (!comp) return [];
      const outer = item.layers.map((l) => ({ overrides: l.overrides, prefix: l.prefix + (item.rel ?? item.raw.id) + '/' }));
      const layers = [{ overrides: (r.overrides ?? {}) as Record<string, Record<string, unknown>>, prefix: '' }, ...outer];
      const instance = item.instance ?? item.raw.id;
      const base = item.path ? item.path + '/' : '';
      return this.doc.children(comp.id).map((c) => ({ raw: c, boxId: `${instance}/${base}${c.id}`, real: false, instance, path: base + c.id, rel: c.id, layers }));
    }
    return this.doc.children(item.raw.id).map((c) => ({
      raw: c, real: item.real, layers: item.layers, instance: item.instance,
      path: item.path != null ? `${item.path}/${c.id}` : undefined,
      rel: item.rel != null ? `${item.rel}/${c.id}` : undefined,
      boxId: item.instance ? `${item.instance}/${item.path}/${c.id}` : c.id,
    }));
  }

  // ------------------------------------------------------------------ sizes
  private ownSize(item: Item, r: DNode, ctx: Ctx, widthHint?: number) {
    const sx = sizing(r, 'x'), sy = sizing(r, 'y');
    if (sx !== 'hug' && sy !== 'hug') return { w: r.w ?? 100, h: r.h ?? 100 };
    const m = this.measure(item, r, ctx, widthHint);
    return { w: sx === 'hug' ? m.w : r.w ?? 100, h: sy === 'hug' ? m.h : r.h ?? 100 };
  }

  /** The size a layer wants when it hugs its content. */
  private measure(item: Item, r: DNode, ctx: Ctx, widthHint?: number): { w: number; h: number } {
    const key = `${item.boxId}|${widthHint ?? ''}`;
    const hit = this.measureCache.get(key);
    if (hit) return hit;
    let out: { w: number; h: number };
    if (r.type === 'text') {
      const wrapAt = textSizing(r) === 'auto-width' ? Infinity : widthHint ?? r.w ?? 100;
      const t = this.text(r, wrapAt);
      out = { w: textSizing(r) === 'auto-width' ? t.width : wrapAt, h: t.height };
    } else if (isContainerish(r) && hasLayout(r) && ctx.depth < 40) {
      const row = r.layout === 'row';
      const sub: Ctx = { modes: modesWith(ctx.modes, r), depth: ctx.depth + 1, site: ctx.site };
      const kids = this.childItems(item, r).map((k) => ({ k, kr: this.resolve(k, sub) })).filter(({ kr }) => kr.visible !== false && !kr.absolute);
      let main = 0, cross = 0;
      const gaps = (r.gap ?? 0) * Math.max(0, kids.length - 1);
      // A width from the parent (a fill or fixed width) decides how text inside wraps, and so the height.
      const ownW = widthHint ?? r.w ?? 0;
      if (row) {
        const sizes = kids.map(({ k, kr }) => ({ k, kr, fill: sizing(kr, 'x') === 'fill', s: this.ownSize(k, kr, sub) }));
        const fixed = sizes.filter((x) => !x.fill).reduce((t, x) => t + x.s.w, 0);
        const fills = sizes.filter((x) => x.fill).length;
        const share = sizing(r, 'x') === 'hug' ? null : Math.max(0, (ownW - pad(r, 'x') - fixed - gaps) / Math.max(1, fills));
        for (const x of sizes) {
          const w = x.fill && share !== null ? share : x.s.w;
          let h = x.s.h;
          if (sizing(x.kr, 'y') === 'hug' && (x.fill || sizing(x.kr, 'x') === 'fixed')) {
            if (x.kr.type === 'text' && textSizing(x.kr) !== 'auto-width') h = this.text(x.kr, w).height;
            else if (x.kr.layout === 'column') h = this.measure(x.k, x.kr, sub, w).h;
          }
          main += w;
          cross = Math.max(cross, h);
        }
      } else {
        const innerCross = ownW - pad(r, 'x');
        for (const { k, kr } of kids) {
          const s = this.ownSize(k, kr, sub, sizing(r, 'x') !== 'hug' && sizing(kr, 'x') === 'fill' ? innerCross : undefined);
          main += s.h;
          cross = Math.max(cross, s.w);
        }
      }
      main += gaps;
      out = row ? { w: main + pad(r, 'x'), h: cross + pad(r, 'y') } : { w: cross + pad(r, 'x'), h: main + pad(r, 'y') };
    } else out = { w: r.w ?? 100, h: r.h ?? 100 };
    this.measureCache.set(key, out);
    return out;
  }

  text(r: DNode, wrapAt: number) {
    const font = fontOf(r);
    const size = r.fontSize ?? 16;
    const lh = (r.lineHeight ?? 1.25) * size;
    const ls = r.letterSpacing ?? 0;
    const all = r.text ?? '';
    const runs = runsOf(r);
    // A stretch's width, with each run's own weight and slant.
    const width = (a: number, b: number) => {
      if (b <= a) return 0;
      if (!runs.length) return this.m.width(all.slice(a, b), font) + ls * (b - a);
      let w = 0;
      for (const p of segments(runs, a, b)) w += this.m.width(all.slice(p.a, p.b), p.run ? runFont(r, p.run) : font);
      return w + ls * (b - a);
    };
    const lines: { text: string; w: number; start: number }[] = [];
    const push = (a: number, b: number) => lines.push({ text: all.slice(a, b), w: width(a, b), start: a });
    let at = 0;
    for (const para of all.split('\n')) {
      const p0 = at;
      at += para.length + 1;
      if (!isFinite(wrapAt)) { push(p0, p0 + para.length); continue; }
      let ls0 = p0, le = p0;   // the line so far: [ls0, le)
      let pos = p0;
      for (const word of para.split(/(\s+)/)) {
        const ws = pos, we = pos + word.length;
        pos = we;
        if (!word) continue;
        const blank = !all.slice(ls0, le).trim();
        if (width(ls0, we) <= wrapAt || blank) {
          if (width(ls0, we) > wrapAt && blank && word.trim()) {
            // A word longer than the line: break it.
            let c0 = ls0;
            for (let i = ws; i < we; i++) { if (width(c0, i + 1) > wrapAt && i > c0) { push(c0, i); c0 = i; } }
            ls0 = c0; le = we;
          } else le = we;
        } else {
          let e = le;
          while (e > ls0 && /\s/.test(all[e - 1])) e--;
          push(ls0, e);
          ls0 = ws; le = we;
          while (ls0 < le && /\s/.test(all[ls0])) ls0++;
        }
      }
      push(ls0, le);
    }
    return { lines, font, lh, width: Math.max(0, ...lines.map((l) => l.w)), height: lines.length * lh };
  }

  // ------------------------------------------------------------------ placing
  private place(item: Item, ctx: Ctx, x: number, y: number, w: number, h: number, parent: Box | null): Box {
    const r = this.resolve(item, ctx);
    const box: Box = { id: item.boxId, node: r, x, y, w, h, children: [], parent, real: item.real, instance: item.instance, path: item.path };
    if (item.raw.type === 'instance' && !item.instance) box.instance = undefined;
    this.boxes.set(box.id, box);
    if (r.type === 'text') {
      const t = this.text(r, textSizing(r) === 'auto-width' ? Infinity : w);
      if (textSizing(r) !== 'fixed' && sizing(r, 'y') === 'hug') box.h = t.height;
      const align = r.textAlign ?? 'left';
      box.lines = t.lines.map((l, i) => ({ text: l.text, w: l.w, start: l.start, y: y + i * t.lh, x: x + (align === 'center' ? (box.w - l.w) / 2 : align === 'right' ? box.w - l.w : 0) }));
      box.font = t.font;
      box.lineHeight = t.lh;
      return box;
    }
    if (!isContainerish(r) || ctx.depth >= 40) return box;
    const sub: Ctx = { modes: modesWith(ctx.modes, r), depth: ctx.depth + 1, site: ctx.site };
    const kids = this.childItems(item, r).map((k) => ({ k, kr: this.resolve(k, sub) }));
    if (!hasLayout(r)) {
      // Constraints: the size this frame was designed at (its component's, for an instance; its own without breakpoint
      // overrides) against the size it has here.
      const ref = this.designSize(item);
      for (const { k, kr } of kids) {
        const s = this.ownSize(k, kr, sub);
        let cx = kr.x ?? 0, cy = kr.y ?? 0, cw = s.w, ch = s.h;
        const raw = this.doc.base?.(k.raw.id) ?? k.raw;
        if (ref && Math.abs(ref.w - w) > 0.01 && !bpSets(raw, this.bp, 'x')) {
          const c = constrain(cx, cw, ref.w, w, kr.constraintX as string | undefined);
          cx = c.pos; if (sizing(kr, 'x') === 'fixed') cw = c.size;
        }
        if (ref && Math.abs(ref.h - h) > 0.01 && !bpSets(raw, this.bp, 'y')) {
          const c = constrain(cy, ch, ref.h, h, kr.constraintY as string | undefined);
          cy = c.pos; if (sizing(kr, 'y') === 'fixed') ch = c.size;
        }
        box.children.push(this.place(k, sub, x + cx, y + cy, cw, ch, box));
      }
      return box;
    }
    const row = r.layout === 'row';
    const innerW = w - pad(r, 'x'), innerH = h - pad(r, 'y');
    const innerMain = row ? innerW : innerH, innerCross = row ? innerH : innerW;
    const gap = r.gap ?? 0;
    const flow = kids.filter(({ kr }) => kr.visible !== false && !kr.absolute);
    const sized = flow.map(({ k, kr }) => {
      const sMain = sizing(kr, row ? 'x' : 'y'), sCross = sizing(kr, row ? 'y' : 'x');
      let cross = sCross === 'fill' ? innerCross : sCross === 'hug' ? (row ? this.ownSize(k, kr, sub).h : this.ownSize(k, kr, sub).w) : (row ? kr.h : kr.w) ?? 100;
      let main = sMain === 'fill' ? 0 : sMain === 'hug' ? (row ? this.ownSize(k, kr, sub).w : this.ownSize(k, kr, sub, cross).h) : (row ? kr.w : kr.h) ?? 100;
      return { k, kr, sMain, sCross, main, cross };
    });
    const fixedMain = sized.filter((s) => s.sMain !== 'fill').reduce((a, s) => a + s.main, 0);
    const fills = sized.filter((s) => s.sMain === 'fill');
    const share = Math.max(0, (innerMain - fixedMain - gap * Math.max(0, sized.length - 1)) / Math.max(1, fills.length));
    for (const s of fills) s.main = share;
    // In a row, wrapped text's height depends on the width it got.
    // In a row, a hugging layer's height depends on the width it got (wrapped text, or a column holding wrapped text).
    for (const s of sized) {
      if (!row || s.sCross !== 'hug') continue;
      if (s.kr.type === 'text' && textSizing(s.kr) !== 'auto-width') s.cross = this.text(s.kr, s.main).height;
      else if (s.kr.layout === 'column' && s.sMain !== 'hug') s.cross = this.measure(s.k, s.kr, sub, s.main).h;
    }
    const used = sized.reduce((a, s) => a + s.main, 0);
    let step = gap;
    let pos = row ? r.padL ?? 0 : r.padT ?? 0;
    const free = innerMain - used - gap * Math.max(0, sized.length - 1);
    if (r.justify === 'center') pos += free / 2;
    else if (r.justify === 'end') pos += free;
    else if (r.justify === 'between' && sized.length > 1) step = (innerMain - used) / (sized.length - 1);
    const crossStart = row ? r.padT ?? 0 : r.padL ?? 0;
    const placed = new Map<Item, Box>();
    for (const s of sized) {
      const off = r.align === 'center' ? (innerCross - s.cross) / 2 : r.align === 'end' ? innerCross - s.cross : 0;
      const bx = row ? x + pos : x + crossStart + off;
      const by = row ? y + crossStart + off : y + pos;
      placed.set(s.k, this.place(s.k, sub, bx, by, row ? s.main : s.cross, row ? s.cross : s.main, box));
      pos += s.main + step;
    }
    for (const { k, kr } of kids) {
      const b = placed.get(k) ?? (() => { const s = this.ownSize(k, kr, sub); return this.place(k, sub, x + (kr.x ?? 0), y + (kr.y ?? 0), s.w, s.h, box); })();
      box.children.push(b);
    }
    return box;
  }
}

function pad(r: DNode, axis: 'x' | 'y') { return axis === 'x' ? (r.padL ?? 0) + (r.padR ?? 0) : (r.padT ?? 0) + (r.padB ?? 0); }

function modesWith(modes: Map<string, string>, n: DNode) {
  if (!n.modes || !Object.keys(n.modes).length) return modes;
  const m = new Map(modes);
  for (const [c, mode] of Object.entries(n.modes)) m.set(c, mode);
  return m;
}

/** Every box in drawing order (parents before children). */
export function* walk(boxes: Box[]): Generator<Box> {
  for (const b of boxes) { yield b; yield* walk(b.children); }
}

/**
 * A variable's value in the modes in effect (a collection's first mode unless a container chose another). On a site's pages
 * the site's own value for that mode wins over the shared one.
 */
export function variableValue(doc: DocLike, varId: string, modes: Map<string, string>, site?: DNode): unknown {
  const v = doc.get(varId);
  if (!v || v.type !== 'variable') return undefined;
  const coll = doc.get(v.parent);
  const first = coll?.modeList?.[0]?.id;
  const mode = (coll && modes.get(coll.id)) ?? first ?? '';
  const own = site?.tokens?.[varId];
  if (own && own[mode] !== undefined) return own[mode];
  return v.values?.[mode] ?? (first ? v.values?.[first] : undefined);
}
