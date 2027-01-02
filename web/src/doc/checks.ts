// Design checks: what a reviewer would otherwise catch by eye. Colours and sizes that aren't the file's variables (with a fix
// when a variable has exactly that value), text whose colour contrast is too low to read (WCAG 2.2: 4.5:1, 3:1 for large
// text), text too small to read, and images without a picture. They run on the base design in the browser; nothing is
// stored, and they don't block anything.
import { Box, DocLike, Layout, Measurer } from './layout';
import { DNode, ROOT } from './model';

export type CheckKind = 'colour' | 'size' | 'contrast' | 'small-text' | 'empty-image';

export interface CheckFix { prop: 'fill' | 'stroke' | 'fontSize' | 'gap' | 'radius'; varId: string; varName: string }

export interface CheckIssue {
  kind: CheckKind;
  /** The layer: a node id, or for a layer seen through an instance, the box id (instance/path). */
  id: string;
  /** The stored node a fix changes (the layer itself; inside an instance, nothing). */
  nodeId: string | null;
  pageId: string;
  name: string;
  text: string;
  fix?: CheckFix;
  /** Serious: hard to read (contrast, tiny text). Otherwise a tidy-up. */
  serious?: boolean;
}

export const CHECK_LABELS: Record<CheckKind, string> = {
  contrast: 'Low contrast',
  'small-text': 'Text too small',
  colour: 'Colours not from variables',
  size: 'Sizes not from variables',
  'empty-image': 'Images without a picture',
};

interface Variable { id: string; name: string; kind: string; value: unknown }

function variables(doc: DocLike): Variable[] {
  const out: Variable[] = [];
  for (const c of doc.children(ROOT).filter((n) => n.type === 'collection')) {
    const mode = c.modeList?.[0]?.id;
    for (const v of doc.children(c.id)) if (v.type === 'variable' && mode) out.push({ id: v.id, name: v.name ?? v.id, kind: v.kind ?? '', value: v.values?.[mode] });
  }
  return out;
}

/** #rgb / #rrggbb / rgb() / rgba() → [r, g, b, a] (0–255, a 0–1). */
export function parseColour(c: unknown): [number, number, number, number] | null {
  if (typeof c !== 'string') return null;
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [...m[1].split('').map((h) => parseInt(h + h, 16)), 1] as [number, number, number, number];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(s);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  return null;
}

const hex = (c: unknown) => { const p = parseColour(c); return p ? '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : null; };

function luminance([r, g, b]: number[]) {
  const f = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(fg: number[], bg: number[]) {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** A colour drawn over another at its opacity. */
const over = (fg: number[], alpha: number, bg: number[]) => [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha));

/** Which number variables fit which property, by their names ("Text size/16", "Space/24", "Radius/8"). */
const HINTS: Record<'fontSize' | 'gap' | 'radius', RegExp> = {
  fontSize: /(text|font|type)[\s/-]*size|^size\b|typography|^text\//i,
  gap: /space|spacing|gap|gutter/i,
  radius: /radius|corner|round/i,
};

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * What's behind a box: a solid colour, or null when it's a picture or a gradient (then contrast can't be judged here).
 * Looks at the layers drawn before it in each parent (those overlapping it), then the parent's own fill, then up.
 */
function backdrop(b: Box, page: DNode): number[] | null | undefined {
  let child: Box = b;
  for (let p = b.parent; p; child = p, p = p.parent) {
    const i = p.children.indexOf(child);
    for (let k = i - 1; k >= 0; k--) {
      const s = p.children[k];
      if (s.node.visible === false || s.node.mask === true || s.node.type === 'text' || !overlaps(s, b)) continue;
      const r = solid(s);
      if (r !== undefined) return r;
    }
    const r = solid(p);
    if (r !== undefined) return r;
  }
  const pageFill = parseColour(page.fill?.color);
  return pageFill ? pageFill.slice(0, 3) : [255, 255, 255];
}

/** A box's own fill: a colour (undefined when it has none, null when it's a picture or gradient). */
function solid(s: Box): number[] | null | undefined {
  if (s.node.type === 'image' && s.node.assetId) return null;
  if (s.node.type === 'text') return undefined;
  const f = s.node.fill;
  if (!f) return undefined;
  if (f.gradient) return null;
  const c = parseColour(f.color);
  if (!c) return undefined;
  const alpha = (f.opacity ?? 1) * c[3] * (s.node.opacity ?? 1);
  if (alpha < 0.05) return undefined;
  if (alpha >= 0.99) return c.slice(0, 3);
  return null;   // see-through: depends on what's under it; not judged
}

export function runChecks(doc: DocLike, m: Measurer): CheckIssue[] {
  const out: CheckIssue[] = [];
  const vars = variables(doc);
  const colours = vars.filter((v) => v.kind === 'color');
  const numbers = vars.filter((v) => v.kind === 'number');
  const byColour = new Map<string, Variable>();
  for (const v of colours) { const h = hex(v.value); if (h && !byColour.has(h)) byColour.set(h, v); }
  const numberFor = (prop: 'fontSize' | 'gap' | 'radius') => numbers.filter((v) => HINTS[prop].test(v.name));

  for (const page of doc.children(ROOT).filter((n) => n.type === 'page')) {
    if (page.library) continue;   // a linked library's copy: checked in its own file
    // Stored layers: colours and sizes that aren't variables.
    const walk = (id: string) => {
      for (const n of doc.children(id)) {
        const name = n.name ?? n.type;
        const issue = (kind: CheckKind, text: string, fix?: CheckFix) => out.push({ kind, id: n.id, nodeId: n.id, pageId: page.id, name, text, fix });
        // An instance looks like its component (checked there); its own changes are overrides.
        if (n.type === 'instance') continue;
        if (colours.length) {
          for (const prop of ['fill', 'stroke'] as const) {
            const p = n[prop] as { color?: string; gradient?: unknown; opacity?: number } | null | undefined;
            if (!p?.color || p.gradient || n.vars?.[prop]) continue;
            const h = hex(p.color);
            if (!h) continue;
            const v = byColour.get(h);
            const what = prop === 'fill' ? (n.type === 'text' ? 'Text colour' : 'Fill') : 'Border';
            issue('colour', v ? `${what} ${h} is ${v.name}'s value but isn't bound to it.` : `${what} ${h} isn't one of the file's colours.`, v ? { prop, varId: v.id, varName: v.name } : undefined);
          }
        }
        for (const prop of ['fontSize', 'gap', 'radius'] as const) {
          const value = n[prop] as number | undefined;
          const list = numberFor(prop);
          if (value === undefined || !list.length || n.vars?.[prop] || prop === 'gap' && !(n.layout === 'row' || n.layout === 'column')) continue;
          if (prop === 'radius' && value <= 0) continue;
          const v = list.find((x) => Number(x.value) === value);
          const what = prop === 'fontSize' ? 'Text size' : prop === 'gap' ? 'Gap' : 'Corner radius';
          if (v) issue('size', `${what} ${value} is ${v.name}'s value but isn't bound to it.`, { prop, varId: v.id, varName: v.name });
          else {
            const near = [...list].sort((a, b) => Math.abs(Number(a.value) - value) - Math.abs(Number(b.value) - value))[0];
            issue('size', `${what} ${value} isn't on the scale${near ? ` (nearest: ${near.name}, ${near.value})` : ''}.`);
          }
        }
        if (n.type === 'image' && !n.assetId && n.cmsType !== 'none') issue('empty-image', 'This image has no picture yet.');
        walk(n.id);
      }
    };
    walk(page.id);

    // Drawn text (instances included, with their overrides and variable values): size and contrast.
    const L = new Layout(doc, m, null);
    const visit = (b: Box, hidden: boolean) => {
      const off = hidden || b.node.visible === false || (b.node.opacity ?? 1) < 0.05;
      if (!off && b.node.type === 'text' && (b.node.text ?? '').trim()) {
        const name = b.node.name ?? (b.node.text ?? '').slice(0, 30);
        const base = { id: b.id, nodeId: b.real ? b.id : null, pageId: page.id, name, serious: true };
        const size = b.node.fontSize ?? 16;
        if (size < 12) out.push({ ...base, kind: 'small-text', text: `${size}px text is hard to read. Use 12px or more (14px or more for body text).` });
        const fg = parseColour(b.node.fill?.color ?? '#000000');
        const bg = backdrop(b, page);
        if (fg && bg && !b.node.fill?.gradient) {
          const alpha = fg[3] * (b.node.fill?.opacity ?? 1) * (b.node.opacity ?? 1);
          const ratio = contrastRatio(over(fg, alpha, bg), bg);
          const large = size >= 24 || size >= 18.66 && (b.node.fontWeight ?? 400) >= 700;
          const need = large ? 3 : 4.5;
          if (ratio < need) out.push({ ...base, kind: 'contrast', text: `Contrast ${ratio.toFixed(2)}:1 against its background; ${large ? 'large ' : ''}text needs ${need}:1.` });
        }
      }
      for (const c of b.children) visit(c, off);
    };
    for (const top of L.page(page.id)) visit(top, false);
  }
  const order: CheckKind[] = ['contrast', 'small-text', 'colour', 'size', 'empty-image'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
