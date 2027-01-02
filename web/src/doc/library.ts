// The published library: what programs (Keystone CMS over MCP) read. Each component becomes HTML with content slots plus
// CSS, and the file's variables become design tokens. Built from the same layout and CSS as Code export.
import { Box, DocLike, hasLayout, sizing } from './layout';
import { cssBlock, cssFor, cssVarName, esc, isMaskBox, Names, slug, textMarkup, tokens, vectorPathCss, vectorSvg } from './export';
import { runsOf, segments } from './runs';
import { motionAttr, type LayerMotion } from './motion';
import type { DNode } from './model';

export type FieldType = 'text' | 'multiline' | 'rich' | 'image' | 'link' | 'list';

export interface LibraryField {
  /** Used in the slots: {{text:key}}, {{src:key}} / {{alt:key}}, {{href:key}}. Letters, digits and dashes. */
  key: string;
  name: string;
  type: FieldType;
  default: string;
  /** For images: the Atelier asset of the default picture. */
  assetId?: string;
  /** The layer it came from, for people reading the library. */
  layer: string;
  /**
   * Lists (a frame marked "Repeat for each item"): the fields of one item, and the design's sample items (their values by
   * item field key) as default content. The HTML repeats {{each:key}} … {{end:key}} once per item; slots inside use the
   * item's field keys.
   */
  itemFields?: LibraryField[];
  items?: Record<string, { default: string; assetId?: string }>[];
}

/** A slot: a frame where authors place other components. The HTML has {{slot:key}} inside the frame's element. */
export interface LibrarySlot { key: string; name: string; layer: string }

/** One look of a variant set (components marked with the same "Variant set"). */
export interface LibraryVariant { key: string; name: string; html: string }

export interface LibraryComponent {
  id: string; key: string; name: string; description: string;
  width: number; height: number;
  fields: LibraryField[];
  html: string; css: string;
  /** What changes at each breakpoint (wrap in @media (max-width: maxWidth px)). */
  breakpoints?: { id: string; name: string; maxWidth: number; css: string }[];
  previewAssetId?: string;
  assets: string[];
  slots?: LibrarySlot[];
  /** A variant set: each variant's HTML (the component's html is the first one's), fields shared by key. */
  variants?: LibraryVariant[];
}

export interface LibraryTokens {
  collections: { id: string; name: string; slug: string; modes: { id: string; name: string; slug: string }[]; variables: { id: string; name: string; kind: string; cssVar: string; values: Record<string, unknown> }[] }[];
  css: string;
}

/** Layers named like links, and instances of button components, become links unless told otherwise. */
export function isLink(n: DNode, doc: DocLike): boolean {
  if (n.cmsLink === true) return true;
  if (n.cmsLink === false) return false;
  if (/\blink\b/i.test(n.name ?? '')) return true;
  if (n.type === 'instance') return /^button\b/i.test(doc.get(n.componentId)?.name ?? '');
  return false;
}

/** Content fields of text layers: text, or multi-line for long or multi-line texts; "none" keeps the design's text. */
export function textFieldType(n: DNode): FieldType | null {
  if (n.cmsType === 'none') return null;
  if (n.cmsType === 'multiline' || n.cmsType === 'text' || n.cmsType === 'rich') return n.cmsType;
  // Mixed styles: a rich text field, so authors keep the bold, italics and links.
  if (runsOf(n).length) return 'rich';
  const t = n.text ?? '';
  return t.includes('\n') || t.length > 80 ? 'multiline' : 'text';
}

export function buildComponent(doc: DocLike, root: Box): LibraryComponent {
  const comp = root.node;
  const base = `atl-${slug(comp.name ?? 'component')}`;
  const classes = new Names();
  const rules: string[] = [];
  const assets = new Set<string>();
  // Fields go to the component, or to the list item being built (each list has its own keys).
  let scope = { fields: [] as LibraryField[], keys: new Names() };
  const top = scope;
  const slots: LibrarySlot[] = [];
  const slotKeys = new Names();
  let dry = false;       // reading a sample list item: collect its values, write no markup or CSS
  let inList = false;
  const field = (n: DNode, type: FieldType, value: string, suffix = '', assetId?: string) => {
    const name = (fieldLabel(n) || type) + suffix;
    const key = scope.keys.take(slug(name).slice(0, 60));
    scope.fields.push({ key, name, type, default: value, layer: n.name ?? n.type, ...(assetId ? { assetId } : {}) });
    return key;
  };

  const el = (b: Box, parent: Box | null, depth: number): string => {
    const n = b.node;
    if (n.visible === false || (parent && isMaskBox(b))) return '';
    const cls = dry ? 'x' : parent ? classes.take(`${base}__${slug(n.name ?? n.type)}`) : base;
    const css = cssFor(doc, b, parent);
    if (!parent) {
      // On a page the component fills the width it's given, up to its designed width, and grows with its content.
      if (sizing(n, 'x') !== 'hug') { css.width = '100%'; css['max-width'] = `${Math.round(b.w)}px`; }
      else css.width = 'fit-content';
      if (css.height && hasLayout(n)) { css['min-height'] = css.height; delete css.height; }
    }
    // A button component is itself a link; elsewhere links follow isLink.
    const link = isLink(n, doc) || (!parent && /^button\b/i.test(n.name ?? '') && n.cmsLink !== false);
    if (link) { css['text-decoration'] = 'none'; if (n.type !== 'text') css.color = css.color ?? 'inherit'; if (!css.display) css.display = 'block'; }
    if (!dry) rules.push(cssBlock(`.${cls}`, css));
    const pad = '  '.repeat(depth);
    const attrs = [`class="${cls}"`, ...modeAttrs(doc, n)];
    // Motion: names and numbers the page's runtime plays (Keystone checks the same grammar).
    const motion = motionAttr(n.motion as LayerMotion | undefined);
    if (motion) attrs.push(`data-motion="${motion}"`);
    if (link) attrs.push(`href="{{href:${field(n, 'link', '', ' URL')}}}"`);
    const tag = link ? 'a' : n.type === 'text' ? 'p' : 'div';
    if (n.type === 'text') {
      const type = textFieldType(n);
      if (type === 'rich') {
        // The field's HTML is the CMS's rich text (bold, italics, underline, strike-through, links; colours stay in the
        // design only). Its paragraphs sit in the layer without the browser's margins.
        if (!dry) rules.push(cssBlock(`.${cls} *`, { margin: '0', color: 'inherit', 'font-size': 'inherit', 'line-height': 'inherit' }));
        const t = link ? 'span' : 'div';
        return `${pad}<${link ? 'a' : t} ${attrs.join(' ')}>{{rich:${field(n, 'rich', richHtml(n))}}}</${link ? 'a' : t}>`;
      }
      // A fixed text keeps its mixed styles as spans (a link in it becomes a link field).
      const inner = type ? `{{text:${field(n, type, n.text ?? '')}}}` : textMarkup(n, cls, dry ? null : rules, false, link ? () => null : (h) => `{{href:${field(n, 'link', h, ' link')}}}`);
      return `${pad}<${tag} ${attrs.join(' ')}>${inner}</${tag}>`;
    }
    if (n.type === 'image') {
      if (n.assetId) assets.add(n.assetId);
      const key = n.cmsType === 'none' ? null : field(n, 'image', n.name ?? '', '', n.assetId);
      const src = key ? `{{src:${key}}}` : `{{asset:${n.assetId ?? ''}}}`;
      const alt = key ? `{{alt:${key}}}` : esc(n.name ?? '');
      if (!link) return `${pad}<img ${attrs.join(' ')} src="${src}" alt="${alt}">`;
      // An image link: the link takes the layer's place and the picture fills it.
      if (!dry) rules.push(cssBlock(`.${cls}-img`, { display: 'block', width: '100%', height: '100%', 'object-fit': css['object-fit'] ?? 'cover', 'border-radius': 'inherit' }));
      return `${pad}<a ${attrs.join(' ')}><img class="${cls}-img" src="${src}" alt="${alt}"></a>`;
    }
    if (n.type === 'vector') {
      // Inline SVG: its path paint follows the file's variables through CSS, like the other layers.
      if (!dry) rules.push(cssBlock(`.${cls}-p`, vectorPathCss(doc, n)));
      if (!dry && link) rules.push(cssBlock(`.${cls}-svg`, { display: 'block', width: '100%', height: '100%', overflow: 'visible' }));
      const svg = vectorSvg(n, cls);
      return link ? `${pad}<a ${attrs.join(' ')}>${svg.replace(` class="${cls}"`, ` class="${cls}-svg"`)}</a>` : `${pad}${motion ? svg.replace('<svg ', `<svg data-motion="${motion}" `) : svg}`;
    }
    const shown = b.children.filter((c) => c.node.visible !== false);
    // A slot: authors place components here; what's drawn inside is only a preview.
    if (parent && n.cmsSlot === true && !inList && !link && !dry) {
      const name = fieldLabel(n) || 'Content';
      const key = slotKeys.take(slug(name).slice(0, 60));
      slots.push({ key, name, layer: n.name ?? n.type });
      return `${pad}<${tag} ${attrs.join(' ')}>{{slot:${key}}}</${tag}>`;
    }
    // A list: the first child is the item's design, repeated for each item; every child is a sample item.
    if (n.cmsList === true && !inList && !link && !dry && shown.length) {
      const listKey = field(n, 'list', '');
      const list = scope.fields[scope.fields.length - 1];
      const outer = scope;
      inList = true;
      scope = { fields: [], keys: new Names() };
      const item = el(shown[0], b, depth + 1);
      const itemFields = scope.fields;
      const items: Record<string, { default: string; assetId?: string }>[] = [];
      dry = true;
      for (const sample of shown) {
        scope = { fields: [], keys: new Names() };
        el(sample, b, depth + 1);
        // Samples match the item's fields by position and type (their layer names may differ).
        if (scope.fields.length !== itemFields.length || scope.fields.some((f, i) => f.type !== itemFields[i].type)) continue;
        items.push(Object.fromEntries(scope.fields.map((f, i) => [itemFields[i].key, { default: f.default, ...(f.assetId ? { assetId: f.assetId } : {}) }])));
        for (const f of scope.fields) if (f.assetId) assets.add(f.assetId);
      }
      dry = false;
      inList = false;
      scope = outer;
      list.itemFields = itemFields;
      list.items = items;
      return `${pad}<${tag} ${attrs.join(' ')}>\n${pad}  {{each:${listKey}}}\n${item}\n${pad}  {{end:${listKey}}}\n${pad}</${tag}>`;
    }
    const kids = shown.map((c) => el(c, b, depth + 1)).filter(Boolean);
    if (!kids.length) return `${pad}<${tag} ${attrs.join(' ')}></${tag}>`;
    return `${pad}<${tag} ${attrs.join(' ')}>\n${kids.join('\n')}\n${pad}</${tag}>`;
  };
  const html = el(root, null, 0);
  return {
    id: root.id, key: slug(comp.name ?? 'component'), name: comp.name ?? 'Component', description: comp.description ?? '',
    width: Math.round(root.w), height: Math.round(root.h), fields: top.fields, html,
    css: `.${base}, .${base} * { box-sizing: border-box; }\n${rules.join('\n')}\n`,
    assets: [...assets],
    ...(slots.length ? { slots } : {}),
  };
}

/** A variant set's name and this component's variant name, when it's marked as one. */
export function variantOf(n: DNode): { set: string; name: string } | null {
  const set = typeof n.variantSet === 'string' ? n.variantSet.trim() : '';
  if (n.type !== 'component' || !set) return null;
  const name = (typeof n.variantName === 'string' && n.variantName.trim()) || (n.name ?? 'Default');
  return { set, name };
}

/**
 * Components of one variant set as one library component: its id is "set-" and the set's name, its fields are every
 * variant's (shared by key: layers with the same field name are the same field), its HTML is the first variant's, and
 * each variant's HTML is listed. CSS covers all of them (their classes differ).
 */
export function mergeVariants(set: string, parts: { name: string; def: LibraryComponent }[]): LibraryComponent {
  const first = parts[0].def;
  const fields: LibraryField[] = [];
  const vkeys = new Names();
  for (const { def } of parts) for (const f of def.fields) if (!fields.some((x) => x.key === f.key)) fields.push(f);
  const slots: LibrarySlot[] = [];
  for (const { def } of parts) for (const sl of def.slots ?? []) if (!slots.some((x) => x.key === sl.key)) slots.push(sl);
  return {
    id: ('set-' + slug(set)).slice(0, 64), key: slug(set), name: set, description: first.description,
    width: first.width, height: first.height, fields, html: first.html,
    css: parts.map((p) => p.def.css).join(''),
    ...(parts.some((p) => p.def.breakpoints?.length) ? { breakpoints: mergeBreakpoints(parts.map((p) => p.def.breakpoints ?? [])) } : {}),
    previewAssetId: first.previewAssetId,
    assets: [...new Set(parts.flatMap((p) => p.def.assets))],
    ...(slots.length ? { slots } : {}),
    variants: parts.map((p) => ({ key: vkeys.take(slug(p.name)), name: p.name, html: p.def.html })),
  };
}

/**
 * What a layer's content field is called: its content-field name, else its layer name, else (for layers still called "Text" or
 * "Text 3") the start of its text, so authors see "Make an appointment" rather than "Text 4".
 */
export function fieldLabel(n: DNode): string {
  const own = (n.cmsName as string | undefined)?.trim();
  if (own) return own;
  const generic = !n.name || /^(text|rectangle|ellipse|frame|image)( \d+)?$/i.test(n.name);
  if (generic && n.type === 'text' && (n.text ?? '').trim()) return (n.text ?? '').trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 40);
  return n.name ?? '';
}

function modeAttrs(doc: DocLike, n: DNode): string[] {
  return Object.entries(n.modes ?? {}).flatMap(([cid, mid]) => {
    const c = doc.get(cid);
    const m = c?.modeList?.find((x) => x.id === mid);
    return c && m ? [`data-${slug(c.name ?? cid)}="${slug(m.name)}"`] : [];
  });
}

export function buildTokens(doc: DocLike, collections: DNode[]): LibraryTokens {
  return {
    collections: collections.map((c) => {
      const modes = (c.modeList ?? []).map((m) => ({ id: m.id, name: m.name, slug: slug(m.name) }));
      return {
        id: c.id, name: c.name ?? 'Tokens', slug: slug(c.name ?? 'tokens'), modes,
        variables: doc.children(c.id).filter((v) => v.type === 'variable').map((v) => ({
          id: v.id, name: v.name ?? v.id, kind: v.kind ?? 'color', cssVar: cssVarName(doc, v.id),
          values: Object.fromEntries(modes.map((m) => [m.slug, v.values?.[m.id] ?? v.values?.[modes[0]?.id ?? '']])),
        })),
      };
    }),
    css: tokens(doc, collections).css,
  };
}

/**
 * The file's tokens as a site sees them: its own values replace the shared ones, and its default modes come first (so they
 * are what :root gets in the CSS).
 */
export function siteView(doc: DocLike, site: DNode): DocLike {
  const view = (n: DNode | undefined): DNode | undefined => {
    if (!n) return n;
    if (n.type === 'variable' && site.tokens?.[n.id]) return { ...n, values: { ...n.values, ...site.tokens[n.id] } };
    if (n.type === 'collection' && site.modes?.[n.id] && n.modeList) {
      const pick = site.modes[n.id];
      return { ...n, modeList: [...n.modeList].sort((a, b) => Number(b.id === pick) - Number(a.id === pick)) };
    }
    return n;
  };
  return { get: (id) => view(doc.get(id)), children: (id) => doc.children(id).map((c) => view(c)!) };
}


/** Variants' breakpoint CSS together, one entry per breakpoint. */
function mergeBreakpoints(lists: NonNullable<LibraryComponent['breakpoints']>[]): NonNullable<LibraryComponent['breakpoints']> {
  const out = new Map<string, NonNullable<LibraryComponent['breakpoints']>[number]>();
  for (const l of lists) for (const b of l) { const cur = out.get(b.id); out.set(b.id, cur ? { ...cur, css: cur.css + '\n' + b.css } : { ...b }); }
  return [...out.values()];
}

/** A text layer as the CMS's rich text: its runs as strong, em, u, s and links; new lines as line breaks. */
export function richHtml(n: DNode): string {
  const text = n.text ?? '';
  const base = n.fontWeight ?? 400;
  const br = (t: string) => esc(t).replace(/\n/g, '<br>');
  return segments(runsOf(n), 0, text.length).map((p) => {
    let t = br(text.slice(p.a, p.b));
    const r = p.run;
    if (!r) return t;
    if (r.strike) t = `<s>${t}</s>`;
    if (r.underline) t = `<u>${t}</u>`;
    if (r.italic && !n.italic) t = `<em>${t}</em>`;
    if ((r.fontWeight ?? base) >= 600 && base < 600) t = `<strong>${t}</strong>`;
    if (r.href) t = `<a href="${esc(r.href)}">${t}</a>`;
    return t;
  }).join('');
}
