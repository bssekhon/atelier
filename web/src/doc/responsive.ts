// Responsive layouts: constraints (how a layer in a plain frame follows its frame's size) and breakpoints (per-width
// overrides of layout properties, kept on each layer as bp[breakpointId], exported as CSS media queries).
import type { DNode } from './model';

export interface Breakpoint { id: string; name: string; width: number; maxWidth: number }

/** Desktop is the base design; these apply below their maxWidth (the root's `breakpoints` can change them). */
export const DEFAULT_BREAKPOINTS: Breakpoint[] = [
  { id: 'tablet', name: 'Tablet', width: 768, maxWidth: 1023 },
  { id: 'mobile', name: 'Mobile', width: 375, maxWidth: 767 },
];

export function breakpointsOf(root: DNode | undefined): Breakpoint[] {
  const list = (root?.breakpoints as Breakpoint[] | undefined)?.filter((b) => b && /^[a-z][a-z0-9-]{0,30}$/.test(b.id) && b.width > 0 && b.maxWidth > 0);
  return list?.length ? list : DEFAULT_BREAKPOINTS;
}

/** What a breakpoint can change. Everything else (colours, text, images…) is the same at every width. */
export const BP_PROPS = new Set([
  'x', 'y', 'w', 'h', 'visible', 'sizeX', 'sizeY', 'layout', 'gap', 'padL', 'padT', 'padR', 'padB', 'justify', 'align',
  'fontSize', 'lineHeight', 'letterSpacing', 'textAlign', 'textSize', 'radius', 'absolute', 'constraintX', 'constraintY',
]);

export type ConstraintX = 'left' | 'right' | 'center' | 'stretch' | 'scale';
export type ConstraintY = 'top' | 'bottom' | 'center' | 'stretch' | 'scale';

/** A layer with a breakpoint's overrides applied (and a responsive top-level frame at the breakpoint's width). */
export function atBreakpoint(n: DNode, bp: Breakpoint | null, topLevel: boolean): DNode {
  if (!bp) return n;
  const o = (n.bp as Record<string, Record<string, unknown>> | undefined)?.[bp.id];
  if (!o && !(topLevel && n.responsive)) return n;
  const out = { ...n, ...(o ?? {}) } as DNode;
  if (topLevel && n.responsive && o?.w === undefined) out.w = bp.width;
  return out;
}

/** Whether a breakpoint override sets this property (then constraints leave it alone: it's designed for that width). */
export function bpSets(n: DNode | undefined, bp: Breakpoint | null, prop: string) {
  return !!bp && (n?.bp as Record<string, Record<string, unknown>> | undefined)?.[bp.id]?.[prop] !== undefined;
}

/**
 * Where a layer in a plain frame goes when the frame is laid out at a different size from the one it was designed at
 * (an instance resized from its component, a frame at a breakpoint, a fill-width frame).
 */
export function constrain(pos: number, size: number, ref: number, actual: number, how: string | undefined): { pos: number; size: number } {
  const d = actual - ref;
  if (!d || !how || how === 'left' || how === 'top') return { pos, size };
  if (how === 'right' || how === 'bottom') return { pos: pos + d, size };
  if (how === 'center') return { pos: pos + d / 2, size };
  if (how === 'stretch') return { pos, size: Math.max(0, size + d) };
  if (how === 'scale' && ref > 0) { const k = actual / ref; return { pos: pos * k, size: size * k }; }
  return { pos, size };
}

/** The ops that keep a plain frame's layers in place by their constraints when the frame changes size (when editing). */
export function constraintOps(children: DNode[], from: { w: number; h: number }, to: { w?: number; h?: number }) {
  const ops: { op: 'set'; id: string; props: Record<string, unknown> }[] = [];
  for (const c of children) {
    const props: Record<string, unknown> = {};
    if (to.w !== undefined && to.w !== from.w && c.constraintX && c.constraintX !== 'left') {
      const r = constrain(c.x ?? 0, c.w ?? 0, from.w, to.w, c.constraintX as string);
      if (Math.round(r.pos) !== (c.x ?? 0)) props.x = Math.round(r.pos);
      if (Math.round(r.size) !== (c.w ?? 0) && c.constraintX !== 'right' && c.constraintX !== 'center') props.w = Math.max(1, Math.round(r.size));
    }
    if (to.h !== undefined && to.h !== from.h && c.constraintY && c.constraintY !== 'top') {
      const r = constrain(c.y ?? 0, c.h ?? 0, from.h, to.h, c.constraintY as string);
      if (Math.round(r.pos) !== (c.y ?? 0)) props.y = Math.round(r.pos);
      if (Math.round(r.size) !== (c.h ?? 0) && c.constraintY !== 'bottom' && c.constraintY !== 'center') props.h = Math.max(1, Math.round(r.size));
    }
    if (Object.keys(props).length) ops.push({ op: 'set', id: c.id, props });
  }
  return ops;
}

// ------------------------------------------------------------------------------------------- media queries
/** Rules of generated CSS by selector (the generators write one `selector {\n  prop: value;\n}` block per rule). */
export function parseRules(css: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const sel = m[1].trim();
    if (sel.startsWith('/*') || sel.startsWith('@')) continue;
    const decls = new Map<string, string>();
    for (const d of m[2].split(';')) { const i = d.indexOf(':'); if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim()); }
    out.set(sel.replace(/^\/\*.*?\*\/\s*/s, ''), decls);
  }
  return out;
}

/** What changes from the base CSS to a breakpoint's (declarations that differ; ones that go away are reset). */
export function cssDiff(base: string, at: string): string {
  const a = parseRules(base), b = parseRules(at);
  const blocks: string[] = [];
  for (const [sel, decls] of b) {
    const was = a.get(sel) ?? new Map();
    const changed: string[] = [];
    for (const [k, v] of decls) if (was.get(k) !== v) changed.push(`  ${k}: ${v};`);
    for (const k of was.keys()) if (!decls.has(k)) changed.push(`  ${k}: ${k === 'display' ? 'revert' : 'unset'};`);
    if (changed.length) blocks.push(`${sel} {\n${changed.join('\n')}\n}`);
  }
  return blocks.join('\n');
}

export const mediaQuery = (bp: Breakpoint, css: string) => css.trim() ? `@media (max-width: ${bp.maxWidth}px) {\n${css.replace(/^/gm, '  ')}\n}` : '';
