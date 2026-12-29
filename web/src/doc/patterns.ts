// Suggestions for the published library: parts of components that look like a list, a variant set or a slot but aren't
// marked as one. They're hints for the designer (Mark it / Not a pattern), never applied by themselves.
import type { DocLike } from './layout';
import type { DNode } from './model';

export type PatternKind = 'list' | 'variant' | 'slot';

export interface PatternSuggestion {
  kind: PatternKind;
  /** The component it's about (for a variant set, the first of them). */
  component: string;
  /** The layers it's about: the list's frame, the slot's frame, or the set's components. */
  ids: string[];
  title: string;
  detail: string;
  /** What "Mark it" sets, per node. */
  mark: Record<string, Record<string, unknown>>;
}

const SLOT_NAME = /\b(slot|content|contents|body|placeholder|area|zone|children|main)\b/i;
const declined = (n: DNode, kind: PatternKind) => Array.isArray(n.cmsNotPattern) && n.cmsNotPattern.includes(kind);
const visible = (doc: DocLike, id: string) => doc.children(id).filter((c) => c.visible !== false);

/** A layer's shape: types and structure (instances by their component), not names, texts or sizes. */
function shape(doc: DocLike, n: DNode, depth = 0): string {
  if (depth > 12) return n.type;
  const own = n.type === 'instance' ? `instance:${n.componentId}` : n.type;
  const kids = n.type === 'instance' ? [] : visible(doc, n.id);
  return kids.length ? `${own}(${kids.map((k) => shape(doc, k, depth + 1)).join(',')})` : own;
}
const size = (s: string) => s.split(/[(,]/).length;

function pageOf(doc: DocLike, n: DNode): DNode | undefined {
  let p: DNode | undefined = n;
  for (let i = 0; p && p.type !== 'page' && i < 100; i++) p = doc.get(p.parent);
  return p?.type === 'page' ? p : undefined;
}

/** "Button / Primary" → ["Button", "Primary"]; names without a slash have no set. */
export function splitVariantName(name: string | undefined): [string, string] | null {
  const m = /^(.+?)\s*\/\s*(.+)$/.exec(name ?? '');
  return m && m[1].trim() && m[2].trim() ? [m[1].trim(), m[2].trim()] : null;
}

/** Every suggestion in the file, or only those about one component. */
export function suggestPatterns(doc: DocLike, nodes: Iterable<DNode>, onlyComponent?: string): PatternSuggestion[] {
  const all = [...nodes];
  const components = all.filter((n) => n.type === 'component');
  const out: PatternSuggestion[] = [];

  for (const c of components) {
    if (onlyComponent && c.id !== onlyComponent) continue;
    const walk = (n: DNode, inList: boolean) => {
      if (n.type === 'instance') return;
      const kids = visible(doc, n.id);
      // A list: three or more parts with the same shape, each more than a single layer (or instances of one component).
      if (!inList && !n.cmsList && !n.cmsSlot && !declined(n, 'list') && kids.length >= 3) {
        const shapes = kids.map((k) => shape(doc, k));
        if (shapes.every((s) => s === shapes[0]) && (size(shapes[0]) >= 2 || kids[0].type === 'instance')) {
          const label = n.id === c.id ? `“${c.name ?? 'Component'}”` : `“${n.name ?? 'Frame'}” in ${c.name ?? 'the component'}`;
          out.push({
            kind: 'list', component: c.id, ids: [n.id],
            title: `${label} has ${kids.length} parts that look the same`,
            detail: 'Make it a list so authors can add, remove and reorder items. The first part becomes the item design; all of them become sample items.',
            mark: { [n.id]: { cmsList: true } },
          });
        }
      }
      // A slot: an empty frame named like a content area.
      if (n.id !== c.id && n.type === 'frame' && kids.length === 0 && !inList && !n.cmsSlot && !n.cmsList && !declined(n, 'slot') && SLOT_NAME.test(n.name ?? '')) {
        out.push({
          kind: 'slot', component: c.id, ids: [n.id],
          title: `“${n.name}” in ${c.name ?? 'the component'} is empty`,
          detail: 'If authors should place other components here, make it a slot.',
          mark: { [n.id]: { cmsSlot: true } },
        });
      }
      for (const k of kids) walk(k, inList || !!n.cmsList);
    };
    walk(c, false);
  }

  // Variant sets: components named "Set / Variant" with two or more variants (per site), not marked yet.
  const groups = new Map<string, DNode[]>();
  for (const c of components) {
    if (typeof c.variantSet === 'string' && c.variantSet.trim()) continue;
    if (declined(c, 'variant')) continue;
    const parts = splitVariantName(c.name);
    if (!parts) continue;
    const key = `${pageOf(doc, c)?.site ?? ''}\u0000${parts[0].toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    if (onlyComponent && !list.some((c) => c.id === onlyComponent)) continue;
    const set = splitVariantName(list[0].name)![0];
    const names = list.map((c) => splitVariantName(c.name)![1]);
    out.push({
      kind: 'variant', component: list[0].id, ids: list.map((c) => c.id),
      title: `${list.length} components look like variants of “${set}”`,
      detail: `${names.join(', ')}. As a variant set they publish as one ${set} with a variant authors pick.`,
      mark: Object.fromEntries(list.map((c, i) => [c.id, { variantSet: set, variantName: names[i] }])),
    });
  }
  return out;
}

/** "Not a pattern": remembered on the layers, so the suggestion doesn't come back. */
export function declineMark(doc: DocLike, s: PatternSuggestion): Record<string, Record<string, unknown>> {
  return Object.fromEntries(s.ids.map((id) => {
    const prev = doc.get(id)?.cmsNotPattern;
    return [id, { cmsNotPattern: [...new Set([...(Array.isArray(prev) ? prev : []), s.kind])] }];
  }));
}
