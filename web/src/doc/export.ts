// Code from designs: React + CSS, HTML + CSS, design tokens (JSON and CSS variables) and SVG. Positions and sizes come
// from the laid-out boxes, so the code matches what's on the canvas; auto layout becomes flexbox.
import { Box, DocLike, Layout, hasLayout, sizing, textSizing, DEFAULT_FONT } from './layout';
import { blurOf, effectsCss, gradientCss, linearLine, shadowsOf, stopsOf } from './effects';
import type { DNode } from './model';
import { segsOf, toPathData, transformSegs } from './path';
import { runCss, runsOf, segments } from './runs';
import { motionAttr, motionRuntime, type LayerMotion } from './motion';

export interface CodeFile { name: string; content: string }

// ------------------------------------------------------------------------------------------- names
export const slug = (s: string) => (s || 'layer').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'layer';
const pascal = (s: string) => { const p = slug(s).split('-').map((w) => w[0]?.toUpperCase() + w.slice(1)).join(''); return /^[A-Z]/.test(p) ? p : 'C' + p; };
const camel = (s: string) => { const p = pascal(s); return p[0].toLowerCase() + p.slice(1); };

export class Names {
  private used = new Map<string, number>();
  take(base: string) {
    const n = (this.used.get(base) ?? 0) + 1;
    this.used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  }
}

// ------------------------------------------------------------------------------------------- variables
export function cssVarName(doc: DocLike, varId: string) {
  const v = doc.get(varId);
  const c = doc.get(v?.parent);
  return `--${slug(c?.name ?? 'tokens')}-${slug(v?.name ?? varId)}`;
}

function tokenValue(kind: string | undefined, v: unknown) {
  if (kind === 'number') return `${Number(v) || 0}px`;
  if (kind === 'string') return JSON.stringify(String(v ?? ''));
  return String(v ?? 'transparent');
}

export function tokens(doc: DocLike, collections: DNode[]): { json: string; css: string } {
  const json: Record<string, unknown> = {};
  const blocks: string[] = [];
  for (const c of collections) {
    const modes = c.modeList ?? [];
    const vars = doc.children(c.id).filter((v) => v.type === 'variable');
    const group: Record<string, unknown> = {};
    for (const v of vars) {
      const first = modes[0] ? v.values?.[modes[0].id] : undefined;
      const entry: Record<string, unknown> = { $type: v.kind === 'number' ? 'dimension' : v.kind ?? 'color', $value: v.kind === 'number' ? `${Number(first) || 0}px` : first };
      if (modes.length > 1) entry.$extensions = { modes: Object.fromEntries(modes.map((m) => [m.name, v.values?.[m.id]])) };
      group[v.name ?? v.id] = entry;
    }
    json[c.name ?? c.id] = group;
    modes.forEach((m, i) => {
      const lines = vars.map((v) => `  ${cssVarName(doc, v.id)}: ${tokenValue(v.kind, v.values?.[m.id] ?? v.values?.[modes[0].id])};`);
      if (!lines.length) return;
      const sel = i === 0 ? `:root, [data-${slug(c.name ?? '')}="${slug(m.name)}"]` : `[data-${slug(c.name ?? '')}="${slug(m.name)}"]`;
      blocks.push(`/* ${c.name} · ${m.name} */\n${sel} {\n${lines.join('\n')}\n}`);
    });
  }
  return { json: JSON.stringify(json, null, 2), css: blocks.join('\n\n') + (blocks.length ? '\n' : '/* This file has no variables yet. */\n') };
}

// ------------------------------------------------------------------------------------------- CSS for one box
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

function colorCss(color: string, opacity = 1) {
  if (opacity >= 1) return color;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  const a = (m[2] ? parseInt(m[2], 16) / 255 : 1) * opacity;
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * 1000) / 1000})`;
}

// ------------------------------------------------------------------------------------------- masks
/** Layers that are masks: not drawn; their outline clips the layers above them in the same parent, up to the next mask. */
export const isMaskBox = (b: Box) => b.node.mask === true && b.node.visible !== false && ['rect', 'ellipse', 'vector', 'frame'].includes(b.node.type);

/** The mask over a layer: the nearest mask below it among its siblings. */
export function maskOf(b: Box, siblings: readonly Box[] | undefined = b.parent?.children): Box | null {
  if (!siblings || isMaskBox(b)) return null;
  const i = siblings.indexOf(b);
  for (let j = i - 1; j >= 0; j--) if (isMaskBox(siblings[j])) return siblings[j];
  return null;
}

/** A mask's outline as SVG path data, moved by (dx, dy). */
export function maskPath(m: Box, dx: number, dy: number): string {
  const n = m.node;
  const x = m.x + dx, y = m.y + dy;
  if (n.type === 'vector') {
    const vw = n.vw || m.w || 1, vh = n.vh || m.h || 1;
    return toPathData(transformSegs(segsOf(n.path), [m.w / vw, 0, 0, m.h / vh, x, y]));
  }
  if (n.type === 'ellipse') {
    const rx = m.w / 2, ry = m.h / 2;
    return `M${r(x)} ${r(y + ry)}A${r(rx)} ${r(ry)} 0 1 0 ${r(x + m.w)} ${r(y + ry)}A${r(rx)} ${r(ry)} 0 1 0 ${r(x)} ${r(y + ry)}Z`;
  }
  const k = Math.max(0, Math.min(n.radius ?? 0, m.w / 2, m.h / 2));
  if (!k) return `M${r(x)} ${r(y)}H${r(x + m.w)}V${r(y + m.h)}H${r(x)}Z`;
  return `M${r(x + k)} ${r(y)}H${r(x + m.w - k)}A${r(k)} ${r(k)} 0 0 1 ${r(x + m.w)} ${r(y + k)}V${r(y + m.h - k)}A${r(k)} ${r(k)} 0 0 1 ${r(x + m.w - k)} ${r(y + m.h)}H${r(x + k)}A${r(k)} ${r(k)} 0 0 1 ${r(x)} ${r(y + m.h - k)}V${r(y + k)}A${r(k)} ${r(k)} 0 0 1 ${r(x + k)} ${r(y)}Z`;
}

/** CSS clip-path for a masked layer, in the layer's own box. */
export function maskCss(b: Box, siblings?: readonly Box[]): string | null {
  const m = maskOf(b, siblings);
  if (!m) return null;
  const rule = m.node.type === 'vector' && m.node.fillRule === 'evenodd' ? 'evenodd, ' : '';
  return `path(${rule}'${maskPath(m, -b.x, -b.y)}')`;
}

export function cssFor(doc: DocLike, b: Box, parent: Box | null): Record<string, string> {
  const n = b.node;
  const v = (prop: string, fallback: string) => (n.vars?.[prop] && doc.get(n.vars[prop]) ? `var(${cssVarName(doc, n.vars[prop])})` : fallback);
  const css: Record<string, string> = {};
  const isText = n.type === 'text';
  const p = parent?.node;
  const inFlow = !!p && hasLayout(p) && !n.absolute;
  const sx = sizing(n, 'x'), sy = sizing(n, 'y');
  const widthCss = () => (isText && textSizing(n) === 'auto-width' ? null : sx === 'hug' ? null : v('w', px(b.w)));
  const heightCss = () => (isText && textSizing(n) !== 'fixed' ? null : sy === 'hug' ? null : v('h', px(b.h)));
  if (n.visible === false) css.display = 'none';
  if (!parent) {
    css.position = 'relative';
    const w = widthCss(), h = heightCss();
    if (w) css.width = w;
    if (h) css.height = h;
  } else if (inFlow) {
    const row = p!.layout === 'row';
    if (sx === 'fill') { if (row) { css.flex = '1 1 0'; css['min-width'] = '0'; } else css['align-self'] = 'stretch'; }
    else { const w = widthCss(); if (w) css.width = w; }
    if (sy === 'fill') { if (!row) { css.flex = '1 1 0'; css['min-height'] = '0'; } else css['align-self'] = 'stretch'; }
    else { const h = heightCss(); if (h) css.height = h; }
    if ((row ? sx : sy) !== 'fill') css['flex-shrink'] = '0';
  } else {
    css.position = 'absolute';
    const w = widthCss(), h = heightCss();
    // Constraints become CSS, so the layer follows its frame between breakpoints too.
    const lx = b.x - parent.x, ty = b.y - parent.y, rx = parent.w - lx - b.w, by = parent.h - ty - b.h;
    const cx = n.constraintX as string | undefined, cy = n.constraintY as string | undefined;
    if (cx === 'right') { css.right = px(rx); if (w) css.width = w; }
    else if (cx === 'center') { css.left = `calc(50% + ${px(lx + b.w / 2 - parent.w / 2)})`; css.transform = 'translateX(-50%)'; if (w) css.width = w; }
    else if (cx === 'stretch') { css.left = px(lx); css.right = px(rx); }
    else if (cx === 'scale' && parent.w > 0) { css.left = `${+((lx / parent.w) * 100).toFixed(3)}%`; css.width = `${+((b.w / parent.w) * 100).toFixed(3)}%`; }
    else { css.left = px(lx); if (w) css.width = w; }
    if (cy === 'bottom') { css.bottom = px(by); if (h) css.height = h; }
    else if (cy === 'center') { css.top = `calc(50% + ${px(ty + b.h / 2 - parent.h / 2)})`; css.transform = css.transform ? 'translate(-50%, -50%)' : 'translateY(-50%)'; if (h) css.height = h; }
    else if (cy === 'stretch') { css.top = px(ty); css.bottom = px(by); }
    else if (cy === 'scale' && parent.h > 0) { css.top = `${+((ty / parent.h) * 100).toFixed(3)}%`; css.height = `${+((b.h / parent.h) * 100).toFixed(3)}%`; }
    else { css.top = px(ty); if (h) css.height = h; }
  }
  if (hasLayout(n) && n.type !== 'text') {
    css.display = n.visible === false ? 'none' : 'flex';
    css['flex-direction'] = n.layout === 'row' ? 'row' : 'column';
    if (n.gap) css.gap = v('gap', px(n.gap));
    const pads = ['padT', 'padR', 'padB', 'padL'].map((k) => (n.vars?.[k] ? v(k, '0') : px((n[k] as number) ?? 0)));
    if (pads.some((x) => x !== '0px')) css.padding = pads.every((x) => x === pads[0]) ? pads[0] : pads[0] === pads[2] && pads[1] === pads[3] ? `${pads[0]} ${pads[1]}` : pads.join(' ');
    if (n.justify && n.justify !== 'start') css['justify-content'] = { center: 'center', end: 'flex-end', between: 'space-between' }[n.justify];
    css['align-items'] = { start: 'flex-start', center: 'center', end: 'flex-end' }[n.align ?? 'start'];
    if (b.children.some((c) => c.node.absolute) && css.position !== 'absolute') css.position = 'relative';
  } else if (b.children.length && !css.position) css.position = 'relative';
  if (n.type === 'vector') {
    // Drawn by its inline <svg>: its paint and line go on the path (vectorPathCss), not on the box.
    css.display = n.visible === false ? 'none' : 'block';
    css.overflow = 'visible';
    if (n.opacity !== undefined && n.opacity < 1) css.opacity = v('opacity', String(n.opacity));
    return css;
  }
  const grad = n.fill?.gradient && !n.vars?.fill ? gradientCss(n.fill.gradient, n.fill.opacity) : null;
  if (n.fill && !isText && n.type !== 'image') css.background = grad ?? v('fill', colorCss(n.fill.color, n.fill.opacity));
  if (isText && grad) { css.background = grad; css['-webkit-background-clip'] = 'text'; css['background-clip'] = 'text'; css.color = 'transparent'; }
  else if (isText) css.color = v('fill', colorCss(n.fill?.color ?? '#000000', n.fill?.opacity));
  if (n.type === 'ellipse') css['border-radius'] = '50%';
  else if (n.radius || n.vars?.radius) css['border-radius'] = v('radius', px(n.radius ?? 0));
  if (n.stroke && n.stroke.width > 0) { css.border = `${px(n.stroke.width)} solid ${v('stroke', n.stroke.color)}`; css['box-sizing'] = 'border-box'; }
  Object.assign(css, effectsCss(n, isText));
  if (n.opacity !== undefined && n.opacity < 1) css.opacity = v('opacity', String(n.opacity));
  if (n.clip) css.overflow = 'hidden';
  if (isText) {
    css.margin = '0';
    css['font-family'] = n.fontFamily || DEFAULT_FONT;
    css['font-size'] = v('fontSize', px(n.fontSize ?? 16));
    if ((n.fontWeight ?? 400) !== 400) css['font-weight'] = String(n.fontWeight);
    if (n.italic) css['font-style'] = 'italic';
    css['line-height'] = String(n.lineHeight ?? 1.25);
    if (n.letterSpacing) css['letter-spacing'] = px(n.letterSpacing);
    if (n.textAlign && n.textAlign !== 'left') css['text-align'] = n.textAlign;
    css['white-space'] = textSizing(n) === 'auto-width' ? 'pre' : 'pre-wrap';
  }
  if (n.type === 'image') { css['object-fit'] = n.fit === 'fit' ? 'contain' : 'cover'; css.display = n.visible === false ? 'none' : 'block'; }
  const clip = parent ? maskCss(b, parent.children) : null;
  if (clip) css['clip-path'] = clip;
  return css;
}

export const cssBlock = (sel: string, css: Record<string, string>) => `${sel} {\n${Object.entries(css).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`;
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A vector's path paint and line, for the path inside its <svg> (stroke width stays as drawn when the svg is scaled). */
export function vectorPathCss(doc: DocLike, n: DNode): Record<string, string> {
  const v = (prop: string, fallback: string) => (n.vars?.[prop] && doc.get(n.vars[prop]) ? `var(${cssVarName(doc, n.vars[prop])})` : fallback);
  const css: Record<string, string> = {};
  css.fill = n.fill ? v('fill', n.fill.color) : 'none';
  if (n.fill && n.fill.opacity !== undefined && n.fill.opacity < 1) css['fill-opacity'] = String(n.fill.opacity);
  if (n.stroke && n.stroke.width > 0) {
    css.stroke = v('stroke', n.stroke.color);
    css['stroke-width'] = px(n.stroke.width);
    if (n.strokeCap && n.strokeCap !== 'butt') css['stroke-linecap'] = n.strokeCap;
    if (n.strokeJoin && n.strokeJoin !== 'miter') css['stroke-linejoin'] = n.strokeJoin;
    css['vector-effect'] = 'non-scaling-stroke';
  }
  return css;
}

/** A vector as inline SVG: its path in its own coordinates, stretched to the box as on the canvas. */
export function vectorSvg(n: DNode, cls: string, jsx = false): string {
  const vw = +(n.vw || n.w || 1), vh = +(n.vh || n.h || 1);
  const d = esc(n.path ?? '');
  const rule = n.fillRule === 'evenodd' ? (jsx ? ' fillRule="evenodd"' : ' fill-rule="evenodd"') : '';
  const c = jsx ? 'className' : 'class';
  return `<svg ${c}="${cls}" viewBox="0 0 ${r(vw)} ${r(vh)}" ${jsx ? 'preserveAspectRatio' : 'preserveaspectratio'}="none" aria-hidden="true" focusable="false"><path ${c}="${cls}-p" d="${d}"${rule}${jsx ? ' />' : '></path>'}</svg>`;
}

function modeAttrs(doc: DocLike, n: DNode): [string, string][] {
  return Object.entries(n.modes ?? {}).map(([cid, mid]) => {
    const c = doc.get(cid);
    const m = c?.modeList?.find((x) => x.id === mid);
    return [`data-${slug(c?.name ?? cid)}`, slug(m?.name ?? mid)];
  }).filter(([, m]) => !!m) as [string, string][];
}

function usedVariables(boxes: Box[]): Set<string> {
  const s = new Set<string>();
  const visit = (b: Box) => { for (const id of Object.values(b.node.vars ?? {})) s.add(id); b.children.forEach(visit); };
  boxes.forEach(visit);
  return s;
}

function collectionsFor(doc: DocLike, varIds: Set<string>) {
  const ids = new Set([...varIds].map((v) => doc.get(v)?.parent).filter(Boolean) as string[]);
  return [...ids].map((id) => doc.get(id)!).filter(Boolean);
}

// ------------------------------------------------------------------------------------------- mixed text styles
/**
 * A text layer's contents with its style runs: each run a span (or a link) with its own class, whose CSS is added to
 * `rules`. `jsx` writes React's form. `href` decides what a run's link becomes (null: the run keeps its look, no link).
 */
export function textMarkup(n: DNode, cls: string, rules: string[] | null, jsx = false, href: (h: string) => string | null = (h) => esc(h)): string {
  const text = n.text ?? '';
  const runs = runsOf(n);
  const lit = (t: string) => (jsx ? `{${JSON.stringify(t)}}` : esc(t));
  if (!runs.length) return lit(text);
  const seen = new Map<string, string>();
  return segments(runs, 0, text.length).map((p) => {
    const t = lit(text.slice(p.a, p.b));
    if (!p.run) return t;
    const css = runCss(n, p.run);
    const key = JSON.stringify(css);
    let rc = seen.get(key);
    if (!rc) { rc = `${cls}-r${seen.size + 1}`; seen.set(key, rc); rules?.push(cssBlock(`.${rc}`, css)); }
    const link = p.run.href ? href(p.run.href) : null;
    const c = jsx ? `className="${rc}"` : `class="${rc}"`;
    return link !== null ? `<a ${c} href="${link}">${t}</a>` : `<span ${c}>${t}</span>`;
  }).join('');
}

// ------------------------------------------------------------------------------------------- motion
/** A layer's data-motion attribute (with a leading space), or ''. */
export function motionAttrOf(n: DNode): string {
  const m = motionAttr(n.motion as LayerMotion | undefined);
  return m ? ` data-motion="${m}"` : '';
}
/** Puts data-motion on an inline svg's opening tag. */
const svgWithMotion = (svg: string, n: DNode) => { const a = motionAttrOf(n); return a ? svg.replace('<svg ', `<svg${a} `) : svg; };

// ------------------------------------------------------------------------------------------- HTML
export function toHtml(doc: DocLike, root: Box, origin = location.origin): CodeFile[] {
  const names = new Names();
  const rules: string[] = [];
  let moving = false;
  const el = (b: Box, parent: Box | null, depth: number): string => {
    if (isMaskBox(b)) return '';
    const cls = names.take(slug(b.node.name ?? b.node.type));
    rules.push(cssBlock(`.${cls}`, cssFor(doc, b, parent)));
    const pad = '  '.repeat(depth);
    const attrs = [`class="${cls}"`, ...modeAttrs(doc, b.node).map(([k, v]) => `${k}="${v}"`)].join(' ') + motionAttrOf(b.node);
    if (motionAttrOf(b.node)) moving = true;
    if (b.node.type === 'text') return `${pad}<p ${attrs}>${textMarkup(b.node, cls, rules)}</p>`;
    if (b.node.type === 'image') return `${pad}<img ${attrs} src="${origin}/api/assets/${b.node.assetId}" alt="${esc(b.node.name ?? '')}">`;
    if (b.node.type === 'vector') { rules.push(cssBlock(`.${cls}-p`, vectorPathCss(doc, b.node))); return `${pad}${svgWithMotion(vectorSvg(b.node, cls), b.node)}`; }
    if (!b.children.length) return `${pad}<div ${attrs}></div>`;
    return `${pad}<div ${attrs}>\n${b.children.map((c) => el(c, b, depth + 1)).filter(Boolean).join('\n')}\n${pad}</div>`;
  };
  const body = el(root, null, 2);
  const toks = tokens(doc, collectionsFor(doc, usedVariables([root])));
  const css = `${toks.css}\n* { box-sizing: border-box; }\n\n${rules.join('\n\n')}\n`;
  const html = `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${esc(root.node.name ?? 'Design')}</title>\n  <link rel="stylesheet" href="styles.css">\n${moving ? '  <script type="module">import { startMotion } from \'./motion.js\'; startMotion();</script>\n' : ''}</head>\n<body>\n${body}\n</body>\n</html>\n`;
  // Motion: a small runtime that plays data-motion with the Motion library (from a CDN here; install it with npm to host it).
  return [{ name: 'index.html', content: html }, { name: 'styles.css', content: css }, ...(moving ? [{ name: 'motion.js', content: motionRuntime('https://cdn.jsdelivr.net/npm/motion@15/+esm') }] : [])];
}

// ------------------------------------------------------------------------------------------- React
/**
 * A React component for the layer, plus one per component it uses. Instances become elements of their component, with
 * each text layer of the component as a prop (so overridden texts carry over).
 */
export function toReact(doc: DocLike, L: Layout, root: Box, origin = location.origin): CodeFile[] {
  const names = new Names();
  const rules: string[] = [];
  let moving = false;
  const components = new Map<string, { fn: string; props: Map<string, { prop: string; text: string; path: string }>; code?: string }>();
  const fnNames = new Names();

  const componentInfo = (compId: string) => {
    let info = components.get(compId);
    if (info) return info;
    const comp = doc.get(compId)!;
    info = { fn: pascal(fnNames.take(slug(comp.name ?? 'Component'))), props: new Map() };
    components.set(compId, info);
    const propNames = new Names();
    const visit = (id: string, base: string) => { for (const c of doc.children(id)) { if (c.type === 'text') info!.props.set(c.id, { prop: camel(propNames.take(slug(c.name ?? 'text'))), text: c.text ?? '', path: base + c.id }); if (c.type !== 'instance') visit(c.id, base + c.id + '/'); } };
    visit(compId, '');
    const cb = L.boxes.get(compId) ?? L.layer(compId);
    if (cb) {
      const args = [...info.props.values()].map((p) => `${p.prop} = ${JSON.stringify(p.text)}`);
      const types = [...info.props.values()].map((p) => `${p.prop}?: string`);
      const body = jsx(cb, null, 2, { compId, info }, true);
      info.code = `export function ${info.fn}({ ${[...args, 'className'].join(', ')} }: { ${[...types, 'className?: string'].join('; ')} }) {\n  return (\n${body}\n  );\n}`;
    }
    return info;
  };

  // Layers of a component refer to their text props; everything else is literal.
  const jsx = (b: Box, parent: Box | null, depth: number, inComp: { compId: string; info: { props: Map<string, { prop: string }> } } | null, isCompRoot = false): string => {
    if (isMaskBox(b) && parent) return '';
    const pad = '  '.repeat(depth);
    const n = b.node;
    const cls = names.take(slug(n.name ?? n.type));
    const css = cssFor(doc, b, parent);
    // A component's own rule has no specificity, so where an instance sits (its own class) always wins.
    rules.push(cssBlock(isCompRoot ? `:where(.${cls})` : `.${cls}`, css));
    const modeA = modeAttrs(doc, n).map(([k, v]) => ` ${k}="${v}"`).join('') + motionAttrOf(n);
    if (motionAttrOf(n)) moving = true;
    const className = isCompRoot ? `className={['${cls}', className].filter(Boolean).join(' ')}` : `className="${cls}"`;
    if (n.type === 'instance' && n.componentId && doc.get(n.componentId)) {
      const info = componentInfo(n.componentId);
      const props = [...info.props.values()].map((p) => {
        const o = (n.overrides ?? {})[p.path]?.text;
        return o !== undefined ? ` ${p.prop}=${JSON.stringify(String(o))}` : '';
      }).join('');
      return `${pad}<${info.fn} className="${cls}"${props} />`;
    }
    if (n.type === 'text') {
      const raw = b.id.split('/').pop()!;
      const prop = inComp?.info.props.get(raw)?.prop;
      return `${pad}<p ${className}${modeA}>${prop ? `{${prop}}` : textMarkup(n, cls, rules, true)}</p>`;
    }
    if (n.type === 'image') return `${pad}<img ${className}${modeA} src="${origin}/api/assets/${n.assetId}" alt=${JSON.stringify(n.name ?? '')} />`;
    if (n.type === 'vector') { rules.push(cssBlock(`.${cls}-p`, vectorPathCss(doc, n))); return `${pad}${svgWithMotion(vectorSvg(n, cls, true), n)}`; }
    if (!b.children.length) return `${pad}<div ${className}${modeA} />`;
    return `${pad}<div ${className}${modeA}>\n${b.children.map((c) => jsx(c, b, depth + 1, inComp)).filter(Boolean).join('\n')}\n${pad}</div>`;
  };

  let main: string;
  if (root.node.type === 'component') {
    componentInfo(root.id);
    main = '';
  } else {
    const fn = pascal(fnNames.take(slug(root.node.name ?? 'Design')));
    main = `export function ${fn}() {\n  return (\n${jsx(root, null, 2, null)}\n  );\n}`;
  }
  const comps = [...components.values()].map((c) => c.code).filter(Boolean).reverse();
  const toks = tokens(doc, collectionsFor(doc, usedVariables([root, ...[...components.keys()].map((id) => L.boxes.get(id) ?? L.layer(id)).filter(Boolean) as Box[]])));
  let code = [...comps, main].filter(Boolean).join('\n\n');
  // Motion: each component starts the motion of what it shows (the runtime plays data-motion with the Motion library).
  if (moving) code = `import { useEffect } from 'react';\nimport { startMotion } from './motion-runtime.js';\n\nfunction useDesignMotion() {\n  useEffect(() => startMotion(), []);\n}\n\n` + code.replace(/\) \{\n {2}return \(\n/g, ') {\n  useDesignMotion();\n  return (\n');
  const tsx = `import './styles.css';\n${moving ? '' : '\n'}${code}\n`;
  return [{ name: `${pascal(slug(root.node.name ?? 'Design'))}.tsx`, content: tsx }, { name: 'styles.css', content: `${toks.css}\n* { box-sizing: border-box; }\n\n${rules.join('\n\n')}\n` },
    ...(moving ? [{ name: 'motion-runtime.js', content: motionRuntime('motion') }] : [])];
}

// ------------------------------------------------------------------------------------------- SVG
export function toSvg(root: Box, images: Record<string, string> = {}): string {
  const defs: string[] = [];
  let clipN = 0;
  const shape = (b: Box, attrs: string) => {
    if (b.node.type === 'ellipse') return `<ellipse cx="${r(b.x + b.w / 2)}" cy="${r(b.y + b.h / 2)}" rx="${r(b.w / 2)}" ry="${r(b.h / 2)}" ${attrs}/>`;
    const rad = Math.min(b.node.radius ?? 0, b.w / 2, b.h / 2);
    return `<rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}"${rad ? ` rx="${r(rad)}"` : ''} ${attrs}/>`;
  };
  const el = (b: Box): string => {
    const n = b.node;
    if (n.visible === false) return '';
    const parts: string[] = [];
    let op = n.opacity !== undefined && n.opacity < 1 ? ` opacity="${n.opacity}"` : '';
    // Effects: one filter with the layer blur and the drop shadows; blend modes as CSS, which SVG viewers understand.
    const drops = shadowsOf(n, 'drop'), blur = blurOf(n, 'layer-blur');
    if (drops.length || blur > 0) {
      const id = `fx${++clipN}`;
      const prim = [...(blur > 0 ? [`<feGaussianBlur in="SourceGraphic" stdDeviation="${r(blur / 2)}" result="b"/>`] : []),
        ...[...drops].reverse().map((e, i) => `<feDropShadow in="${blur > 0 ? 'b' : 'SourceGraphic'}" dx="${r(e.x)}" dy="${r(e.y)}" stdDeviation="${r(e.blur / 2)}" flood-color="${e.color.slice(0, 7)}" flood-opacity="${e.color.length === 9 ? r(parseInt(e.color.slice(7), 16) / 255) : 1}" result="s${i}"/>`)];
      const merge = drops.length ? `<feMerge>${drops.map((_, i) => `<feMergeNode in="s${drops.length - 1 - i}"/>`).reverse().join('')}${blur > 0 ? '<feMergeNode in="b"/>' : '<feMergeNode in="SourceGraphic"/>'}</feMerge>` : '';
      defs.push(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">${prim.join('')}${merge}</filter>`);
      op += ` filter="url(#${id})"`;
    }
    if (n.blend && n.blend !== 'normal') op += ` style="mix-blend-mode:${n.blend}"`;
    const paint = (fallback: string) => {
      const g = n.fill?.gradient;
      if (!g) return `fill="${n.fill?.color ?? fallback}"`;
      const id = `gr${++clipN}`;
      const stops = stopsOf(g).map((s) => `<stop offset="${r(s.pos)}" stop-color="${s.color.slice(0, 7)}"${s.color.length === 9 ? ` stop-opacity="${r(parseInt(s.color.slice(7), 16) / 255)}"` : ''}/>`).join('');
      if (g.type === 'radial') defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${r(b.x + b.w / 2)}" cy="${r(b.y + b.h / 2)}" r="${r(Math.hypot(b.w / 2, b.h / 2))}">${stops}</radialGradient>`);
      else { const [x1, y1, x2, y2] = linearLine(g.angle ?? 180, b); defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${r(x1)}" y1="${r(y1)}" x2="${r(x2)}" y2="${r(y2)}">${stops}</linearGradient>`); }
      return `fill="url(#${id})"`;
    };
    if (n.type === 'text') {
      const fill = paint('#000').slice(6, -1);
      const runs = runsOf(n);
      // Mixed styles: a tspan per run, with its weight, slant, colour and decoration.
      const spans = (l: { text: string; start: number }) => !runs.length ? esc(l.text) : segments(runs, l.start, l.start + l.text.length).map((p) => {
        const t = esc((n.text ?? '').slice(p.a, p.b));
        const q = p.run;
        if (!q) return t;
        const deco = [q.underline && 'underline', q.strike && 'line-through'].filter(Boolean).join(' ');
        return `<tspan${q.fontWeight !== undefined ? ` font-weight="${q.fontWeight}"` : ''}${q.italic !== undefined ? ` font-style="${q.italic ? 'italic' : 'normal'}"` : ''}${q.color ? ` fill="${q.color}"` : ''}${deco ? ` text-decoration="${deco}"` : ''}>${t}</tspan>`;
      }).join('');
      for (const l of b.lines ?? []) parts.push(`<text x="${r(l.x)}" y="${r(l.y + (b.lineHeight ?? 20) / 2)}" dominant-baseline="central" font-family="${esc(n.fontFamily || 'system-ui, sans-serif')}" font-size="${n.fontSize ?? 16}" font-weight="${n.fontWeight ?? 400}"${n.italic ? ' font-style="italic"' : ''}${n.letterSpacing ? ` letter-spacing="${n.letterSpacing}"` : ''} fill="${fill}"${n.fill?.opacity !== undefined ? ` fill-opacity="${n.fill.opacity}"` : ''} xml:space="preserve">${spans(l)}</text>`);
      return `<g${op}>${parts.join('')}</g>`;
    }
    if (n.type === 'vector') {
      const vw = n.vw || b.w || 1, vh = n.vh || b.h || 1;
      const d = toPathData(transformSegs(segsOf(n.path), [b.w / vw, 0, 0, b.h / vh, b.x, b.y]));
      const rule = n.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
      const line = n.stroke && n.stroke.width > 0 ? ` stroke="${n.stroke.color}" stroke-width="${n.stroke.width}"${n.strokeCap && n.strokeCap !== 'butt' ? ` stroke-linecap="${n.strokeCap}"` : ''}${n.strokeJoin && n.strokeJoin !== 'miter' ? ` stroke-linejoin="${n.strokeJoin}"` : ''}` : '';
      parts.push(`<path d="${d}"${rule} ${n.fill ? paint('#000') : 'fill="none"'}${n.fill?.opacity !== undefined && n.fill.opacity < 1 ? ` fill-opacity="${n.fill.opacity}"` : ''}${line}/>`);
      return `<g${op}>${parts.join('')}</g>`;
    }
    if (n.fill) parts.push(shape(b, `${paint('#000')}${n.fill.opacity !== undefined && n.fill.opacity < 1 ? ` fill-opacity="${n.fill.opacity}"` : ''}`));
    if (n.type === 'image' && n.assetId) {
      const id = `clip${++clipN}`;
      defs.push(`<clipPath id="${id}">${shape(b, '')}</clipPath>`);
      parts.push(`<image href="${images[n.assetId] ?? `/api/assets/${n.assetId}`}" x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" preserveAspectRatio="${n.fit === 'fit' ? 'xMidYMid meet' : 'xMidYMid slice'}" clip-path="url(#${id})"/>`);
    }
    if (b.children.length) {
      // Masked layers: grouped under the mask before them, clipped by its outline.
      let inner = '';
      let group: { id: string; parts: string[] } | null = null;
      const flush = () => { if (group) inner += `<g clip-path="url(#${group.id})">${group.parts.join('')}</g>`; group = null; };
      for (const c of b.children) {
        if (isMaskBox(c)) {
          flush();
          const id = `mask${++clipN}`;
          defs.push(`<clipPath id="${id}"><path d="${maskPath(c, 0, 0)}"${c.node.type === 'vector' && c.node.fillRule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`);
          group = { id, parts: [] };
          continue;
        }
        if (group) (group as { parts: string[] }).parts.push(el(c)); else inner += el(c);
      }
      flush();
      if (n.clip) { const id = `clip${++clipN}`; defs.push(`<clipPath id="${id}">${shape(b, '')}</clipPath>`); inner = `<g clip-path="url(#${id})">${inner}</g>`; }
      parts.push(inner);
    }
    if (n.stroke && n.stroke.width > 0) {
      const w = n.stroke.width;
      parts.push(shape({ ...b, x: b.x + w / 2, y: b.y + w / 2, w: b.w - w, h: b.h - w, node: { ...n, radius: Math.max(0, (n.radius ?? 0) - w / 2) } }, `fill="none" stroke="${n.stroke.color}" stroke-width="${w}"`));
    }
    return `<g${op}>${parts.join('')}</g>`;
  };
  const body = el(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r(root.w)}" height="${r(root.h)}" viewBox="${r(root.x)} ${r(root.y)} ${r(root.w)} ${r(root.h)}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>\n`;
}
const r = (n: number) => Math.round(n * 100) / 100;

export function download(name: string, data: Blob | string, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Images as data URLs, so a downloaded SVG shows them without signing in to Atelier. */
export async function embedImages(root: Box): Promise<Record<string, string>> {
  const ids = new Set<string>();
  const visit = (b: Box) => { if (b.node.type === 'image' && b.node.assetId) ids.add(b.node.assetId); b.children.forEach(visit); };
  visit(root);
  const out: Record<string, string> = {};
  for (const id of ids) {
    try {
      const blob = await (await fetch(`/api/assets/${id}`)).blob();
      out[id] = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(blob); });
    } catch { /* falls back to the link */ }
  }
  return out;
}
