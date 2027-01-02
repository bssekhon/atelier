import { checkRuns, type TextRun } from './runs';
import { checkMotion, type LayerMotion } from './motion';

// The document model: a flat map of nodes, each with a parent and a fractional key. The same rules as the server's Document.
export type NodeType = 'root' | 'page' | 'frame' | 'rect' | 'ellipse' | 'vector' | 'text' | 'image' | 'component' | 'instance' | 'collection' | 'variable' | 'site';
export type Sizing = 'fixed' | 'hug' | 'fill';
export type Transition = 'instant' | 'dissolve' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down' | 'smart';

/** A solid colour, or a gradient (then `color` is its first stop, for anything that only understands one colour). */
export interface Paint { color: string; opacity?: number; gradient?: Gradient | null }
export interface GradientStop { pos: number; color: string }
/** Linear (angle in degrees, as CSS: 180 runs top to bottom) or radial from the centre. */
export interface Gradient { type: 'linear' | 'radial'; angle?: number; stops: GradientStop[] }
export type Effect =
  | { type: 'drop' | 'inner'; x: number; y: number; blur: number; spread?: number; color: string; hidden?: boolean }
  | { type: 'layer-blur' | 'bg-blur'; radius: number; hidden?: boolean };
export interface Stroke { color: string; width: number }
export interface Shadow { x: number; y: number; blur: number; color: string }
/**
 * What a click does in the presentation: go to a frame (navigate), open one over the current frame (overlay: where it sits,
 * whether a click outside closes it, the backdrop colour), go back, close the top overlay, or open a web address.
 */
export type InteractionAction = 'navigate' | 'overlay' | 'back' | 'close' | 'url';
export type OverlayPosition = 'center' | 'top' | 'bottom' | 'left' | 'right';
export interface Interaction {
  to: string; transition: Transition; duration?: number;
  action?: InteractionAction; position?: OverlayPosition; closeOutside?: boolean; backdrop?: string; url?: string;
}
export interface Mode { id: string; name: string }

/** Every property is optional; readers use the defaults in `defaults`. */
export interface DNode {
  id: string; type: NodeType; parent?: string; key?: string;
  name?: string;
  x?: number; y?: number; w?: number; h?: number;
  rotation?: number; opacity?: number; visible?: boolean; locked?: boolean;
  fill?: Paint | null; stroke?: Stroke | null; radius?: number; shadow?: Shadow | null; clip?: boolean;
  // a mask: this shape clips the layers above it in the same parent (its own paint isn't drawn)
  mask?: boolean;
  // motion on published pages: appear (on load or scrolled into view), hover and press (see doc/motion.ts)
  motion?: LayerMotion | null;
  // effects replace `shadow` once set (older files keep their one shadow there); blend: a CSS mix-blend-mode
  effects?: Effect[] | null; blend?: string | null;
  // auto layout (frame, component, instance)
  layout?: 'none' | 'row' | 'column'; gap?: number; padT?: number; padR?: number; padB?: number; padL?: number;
  justify?: 'start' | 'center' | 'end' | 'between'; align?: 'start' | 'center' | 'end';
  // a layer's own sizing inside an auto layout parent (hug also applies to auto layout frames anywhere)
  sizeX?: Sizing; sizeY?: Sizing; absolute?: boolean;
  // text
  text?: string; runs?: TextRun[] | null; fontSize?: number; fontWeight?: number; fontFamily?: string; italic?: boolean; lineHeight?: number; letterSpacing?: number;
  textAlign?: 'left' | 'center' | 'right'; textSize?: 'auto-width' | 'auto-height' | 'fixed';
  // image
  assetId?: string; fit?: 'fill' | 'fit';
  // vector: SVG path data in its own coordinates (0…vw × 0…vh), drawn stretched to w × h; how its lines end and join
  path?: string; vw?: number; vh?: number; fillRule?: 'nonzero' | 'evenodd'; strokeCap?: 'butt' | 'round' | 'square'; strokeJoin?: 'miter' | 'round' | 'bevel';
  // components
  componentId?: string; overrides?: Record<string, Record<string, unknown>>; description?: string;
  // variables: bindings (property → variable id) on layers; chosen modes (collection id → mode id) on pages and containers
  vars?: Record<string, string>; modes?: Record<string, string>;
  // a linked library's copy (another file's approved components): on its page and its collections; read-only here
  library?: { fileId: string; name: string; version?: number; assets?: Record<string, string> };
  // collections and variables
  modeList?: Mode[]; kind?: 'color' | 'number' | 'string'; values?: Record<string, unknown>;
  // prototyping
  onClick?: Interaction | null; startFrame?: string;
  // content fields for the published library (layers inside components)
  cmsName?: string; cmsType?: 'text' | 'multiline' | 'rich' | 'none'; cmsLink?: boolean;
  // patterns for the published library: a frame repeated for each item (its first child is the item), a slot where authors
  // place components, a component's variant set and name, and suggestions the designer turned down (pattern kinds)
  cmsList?: boolean; cmsSlot?: boolean; variantSet?: string; variantName?: string; cmsNotPattern?: string[];
  // multi-site: a page's site (its key; none = the shared design system); a site node's key, and its token values
  // (variable id → mode id → value) that replace the shared ones on its pages. A site node's `modes` are its default modes.
  site?: string; siteKey?: string; tokens?: Record<string, Record<string, unknown>>;
  [k: string]: unknown;
}

export type Op =
  | { op: 'create'; node: DNode }
  | { op: 'set'; id: string; props: Record<string, unknown> }
  | { op: 'move'; id: string; parent: string; key: string }
  | { op: 'delete'; id: string };

export const ROOT = 'root';
export const LAYERS = new Set<NodeType>(['frame', 'rect', 'ellipse', 'vector', 'text', 'image', 'component', 'instance']);
export const CONTAINERS = new Set<NodeType>(['page', 'frame', 'component']);
const RESERVED = new Set(['id', 'type', 'parent', 'key']);
const ID = /^[A-Za-z0-9:_-]{1,64}$/;
const KEY = /^[0-9A-Za-z]{1,200}$/;

export function canContain(parent: NodeType, child: NodeType): boolean {
  if (child === 'page' || child === 'collection' || child === 'site') return parent === 'root';
  if (child === 'variable') return parent === 'collection';
  return LAYERS.has(child) && CONTAINERS.has(parent);
}

export class DocError extends Error {}

let idCounter = 0;
const idPrefix = Math.random().toString(36).slice(2, 8);
/** IDs unique across everyone editing: a per-tab random prefix and a counter. */
export const newId = () => `${idPrefix}:${(++idCounter).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * Applies operations to a node map in place, with the server's checks, and returns a function that undoes them
 * (so a batch is all or nothing). Nodes are never mutated: a change replaces the node object, so React and caches can
 * compare by reference.
 */
export function applyOps(nodes: Map<string, DNode>, ops: Op[]): { undo: () => void; structural: boolean } {
  const undo: (() => void)[] = [];
  let structural = false;
  const childIndex = () => {
    const m = new Map<string, string[]>();
    for (const n of nodes.values()) if (n.parent) { const a = m.get(n.parent); if (a) a.push(n.id); else m.set(n.parent, [n.id]); }
    return m;
  };
  let index: Map<string, string[]> | null = null;
  const rollback = () => { for (let i = undo.length - 1; i >= 0; i--) undo[i](); };
  const put = (n: DNode) => { const prev = nodes.get(n.id); nodes.set(n.id, n); undo.push(() => (prev ? nodes.set(n.id, prev) : nodes.delete(n.id))); };
  try {
    for (const op of ops) {
      switch (op.op) {
        case 'create': {
          const n = op.node;
          if (!n || !ID.test(n.id ?? '')) throw new DocError('An ID is 1–64 letters, digits, : _ or -.');
          if (nodes.has(n.id)) throw new DocError(`${n.id} already exists.`);
          const parent = nodes.get(n.parent ?? '');
          if (!parent) throw new DocError(`There's no node ${n.parent}.`);
          if (!KEY.test(n.key ?? '')) throw new DocError('A key is letters and digits.');
          if (!canContain(parent.type, n.type)) throw new DocError(`A ${n.type} can't go in a ${parent.type}.`);
          if (n.type === 'instance') checkInstance(nodes, n.componentId, parent.id);
          checkPath(n.path);
          checkRunsProp(n.runs);
          checkInteraction(n.onClick);
          checkMotionProp(n.motion);
          checkOverridePaths(n.overrides);
          const clean: DNode = { ...n };
          for (const k of Object.keys(clean)) if (clean[k] === null) delete clean[k];
          put(clean);
          structural = true;
          index = null;
          break;
        }
        case 'set': {
          const n = nodes.get(op.id);
          if (!n) throw new DocError(`There's no node ${op.id}.`);
          const next: DNode = { ...n };
          for (const [k, v] of Object.entries(op.props)) {
            if (RESERVED.has(k)) throw new DocError(`${k} can't be set (use move).`);
            if (k === 'path') checkPath(v);
            if (k === 'runs') checkRunsProp(v);
            if (k === 'onClick') checkInteraction(v);
            if (k === 'motion') checkMotionProp(v);
            if (k === 'overrides') checkOverridePaths(v);
            if (v === null || v === undefined) delete next[k]; else next[k] = v;
          }
          if (n.type === 'instance' && next.componentId !== n.componentId) checkInstance(nodes, next.componentId, n.parent!);
          put(next);
          break;
        }
        case 'move': {
          const n = nodes.get(op.id);
          if (!n) throw new DocError(`There's no node ${op.id}.`);
          if (n.id === ROOT) throw new DocError("The root can't move.");
          const parent = nodes.get(op.parent);
          if (!parent) throw new DocError(`There's no node ${op.parent}.`);
          if (!KEY.test(op.key)) throw new DocError('A key is letters and digits.');
          if (!canContain(parent.type, n.type)) throw new DocError(`A ${n.type} can't go in a ${parent.type}.`);
          for (let cur: string | undefined = parent.id; cur; cur = nodes.get(cur)?.parent)
            if (cur === n.id) throw new DocError("A layer can't go inside itself.");
          // Instances anywhere in the moved subtree can't end up inside their own component.
          index ??= childIndex();
          const sub = [n.id, ...descendants(index, n.id)];
          for (const id of sub) {
            const d = nodes.get(id)!;
            if (d.type === 'instance') {
              for (let cur: string | undefined = id === n.id ? parent.id : d.parent; cur; cur = cur === n.id ? parent.id : nodes.get(cur)?.parent)
                if (cur === d.componentId) throw new DocError("An instance can't go inside its own component.");
            }
          }
          put({ ...n, parent: op.parent, key: op.key });
          structural = true;
          index = null;
          break;
        }
        case 'delete': {
          const n = nodes.get(op.id);
          if (!n) break;
          if (n.id === ROOT) throw new DocError("The root can't be deleted.");
          if (n.type === 'page' && [...nodes.values()].filter((p) => p.type === 'page').length === 1) throw new DocError("The last page can't be deleted.");
          index ??= childIndex();
          for (const id of [n.id, ...descendants(index, n.id)]) {
            const prev = nodes.get(id)!;
            nodes.delete(id);
            undo.push(() => nodes.set(id, prev));
          }
          structural = true;
          index = null;
          break;
        }
        default:
          throw new DocError('Unknown operation.');
      }
    }
  } catch (e) {
    rollback();
    throw e;
  }
  return { undo: rollback, structural };
}

/** A vector's path is SVG path data (as the server checks). */
function checkPath(v: unknown) {
  if (v !== undefined && v !== null && (typeof v !== 'string' || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/.test(v))) throw new DocError("A vector's path is SVG path data.");
}

/** Paths an instance gives vectors inside it follow the same rule. */
/** A web address a prototype may open (the server's LinkPattern). */
export const PROTOTYPE_URL = /^(https?:\/\/[^\s"'<>\\]{1,1990}|mailto:[^\s"'<>\\]{1,200}|tel:[0-9+() .-]{1,40})$/;
function checkInteraction(v: unknown) {
  if (v === undefined || v === null) return;
  if (typeof v !== 'object') throw new DocError('onClick is an object.');
  const o = v as Record<string, unknown>;
  if (o.url !== undefined && (typeof o.url !== 'string' || !PROTOTYPE_URL.test(o.url))) throw new DocError('A prototype link opens a web or mail address or a phone number.');
  if (o.backdrop !== undefined && (typeof o.backdrop !== 'string' || !/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(o.backdrop))) throw new DocError("An overlay's backdrop is #rrggbb or #rrggbbaa.");
}

function checkMotionProp(v: unknown) {
  const e = checkMotion(v);
  if (e) throw new DocError(e);
}

function checkRunsProp(v: unknown) {
  const e = checkRuns(v);
  if (e) throw new DocError(e);
}

function checkOverridePaths(v: unknown) {
  if (v && typeof v === 'object') for (const o of Object.values(v as Record<string, unknown>)) {
    if (o && typeof o === 'object' && 'path' in o) checkPath((o as { path: unknown }).path);
    if (o && typeof o === 'object' && 'runs' in o) checkRunsProp((o as { runs: unknown }).runs);
    if (o && typeof o === 'object' && 'onClick' in o) checkInteraction((o as { onClick: unknown }).onClick);
    if (o && typeof o === 'object' && 'motion' in o) checkMotionProp((o as { motion: unknown }).motion);
  }
}

function checkInstance(nodes: Map<string, DNode>, componentId: string | undefined, parentId: string) {
  const comp = componentId ? nodes.get(componentId) : undefined;
  if (!comp || comp.type !== 'component') throw new DocError('An instance needs an existing component.');
  for (let cur: string | undefined = parentId; cur; cur = nodes.get(cur)?.parent)
    if (cur === componentId) throw new DocError("An instance can't go inside its own component.");
}

export function descendants(index: Map<string, string[]>, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) for (const c of index.get(stack.pop()!) ?? []) { out.push(c); stack.push(c); }
  return out;
}

/** The ops that undo `ops`, worked out against the state before they were applied. */
export function inverseOps(nodes: Map<string, DNode>, ops: Op[]): Op[] {
  const groups: Op[][] = [];
  const sim = new Map(nodes);
  for (const op of ops) {
    switch (op.op) {
      case 'create': groups.push([{ op: 'delete', id: op.node.id }]); break;
      case 'set': {
        const n = sim.get(op.id);
        if (!n) break;
        const props: Record<string, unknown> = {};
        for (const k of Object.keys(op.props)) props[k] = n[k] ?? null;
        groups.push([{ op: 'set', id: op.id, props }]);
        break;
      }
      case 'move': {
        const n = sim.get(op.id);
        if (n?.parent && n.key) groups.push([{ op: 'move', id: op.id, parent: n.parent, key: n.key }]);
        break;
      }
      case 'delete': {
        const n = sim.get(op.id);
        if (!n) break;
        const byParent = new Map<string, DNode[]>();
        for (const d of sim.values()) if (d.parent) (byParent.get(d.parent) ?? byParent.set(d.parent, []).get(d.parent)!).push(d);
        // Recreate the subtree, parents first.
        const creates: Op[] = [];
        const walk = (d: DNode) => { creates.push({ op: 'create', node: d }); for (const c of byParent.get(d.id) ?? []) walk(c); };
        walk(n);
        groups.push(creates);
        break;
      }
    }
    try { applyOps(sim, [op]); } catch { /* the forward op will be refused anyway */ }
  }
  return groups.reverse().flat();
}

/** The shared design system, as a part name (pages without a site, token collections, the file itself). */
export const SHARED = 'shared';

/** Which part of a multi-site file a node belongs to: its page's site, a site node's key, else the shared design system. */
/** The source file of a linked library's copy that a node is part of (mirrors LinkedLibraries.SourceOf), or null. */
export function librarySource(get: (id: string | undefined) => DNode | undefined, id: string | undefined): string | null {
  for (let n = get(id); n; n = get(n.parent)) {
    if (n.library?.fileId) return n.library.fileId;
    if (n.type === 'page' || n.type === 'root') return null;
  }
  return null;
}

export function partOf(get: (id: string | undefined) => DNode | undefined, id: string | undefined): string {
  for (let n = get(id); n; n = get(n.parent)) {
    if (n.type === 'site') return n.siteKey || SHARED;
    if (n.type === 'page') return n.site || SHARED;
  }
  return SHARED;
}
