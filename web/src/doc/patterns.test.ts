import { describe, expect, it } from 'vitest';
import { Layout } from './layout';
import { buildComponent, mergeVariants } from './library';
import type { DNode } from './model';
import { declineMark, suggestPatterns } from './patterns';

const mono = { width: (s: string) => s.length * 8 };
function docOf(nodes: DNode[]) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => [...map.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : 1)) };
}
const card = (i: number, title: string, asset: string): DNode[] => [
  { id: `c${i}`, type: 'frame', parent: 'cards', key: `K${i}`, name: `Card ${i}`, w: 200, h: 200, layout: 'column' },
  { id: `c${i}p`, type: 'image', parent: `c${i}`, key: 'A', name: 'Photo', w: 200, h: 100, assetId: asset },
  { id: `c${i}t`, type: 'text', parent: `c${i}`, key: 'B', name: i === 1 ? 'Title' : 'Heading', text: title },
];
const base: DNode[] = [
  { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
  { id: 'grid', type: 'component', parent: 'p', key: 'F', name: 'Card grid', w: 700, h: 400, layout: 'column' },
  { id: 'head', type: 'text', parent: 'grid', key: 'A', name: 'Heading', text: 'Our services' },
  { id: 'cards', type: 'frame', parent: 'grid', key: 'B', name: 'Cards', w: 700, h: 200, layout: 'row', gap: 16 },
  ...card(1, 'Primary care', 'a1'), ...card(2, 'Cardiology', 'a2'), ...card(3, 'Pediatrics', 'a3'),
  { id: 'body', type: 'frame', parent: 'grid', key: 'C', name: 'Content', w: 700, h: 80 },
  { id: 'b1', type: 'component', parent: 'p', key: 'G', name: 'Button / Primary', w: 100, h: 40, layout: 'row' },
  { id: 'b1t', type: 'text', parent: 'b1', key: 'A', name: 'Label', text: 'Go' },
  { id: 'b2', type: 'component', parent: 'p', key: 'H', name: 'Button / Ghost', w: 100, h: 40, layout: 'row' },
  { id: 'b2t', type: 'text', parent: 'b2', key: 'A', name: 'Label', text: 'Go' },
];
const build = (nodes: DNode[], id: string) => {
  const d = docOf(nodes);
  const L = new Layout(d, mono);
  L.page('p');
  return buildComponent(d, L.boxes.get(id)!);
};

describe('patterns', () => {
  it('suggests a list, a slot and a variant set, and remembers "not a pattern"', () => {
    const d = docOf(base);
    const s = suggestPatterns(d, base);
    expect(s.map((x) => [x.kind, x.ids])).toEqual([['list', ['cards']], ['slot', ['body']], ['variant', ['b1', 'b2']]]);
    expect(s[2].mark).toEqual({ b1: { variantSet: 'Button', variantName: 'Primary' }, b2: { variantSet: 'Button', variantName: 'Ghost' } });
    expect(suggestPatterns(d, base, 'grid').map((x) => x.kind)).toEqual(['list', 'slot']);
    const declined = base.map((n) => (n.id === 'cards' ? { ...n, ...declineMark(d, s[0]).cards } : n));
    expect(suggestPatterns(docOf(declined), declined).map((x) => x.kind)).toEqual(['slot', 'variant']);
    const marked = base.map((n) => (n.id === 'cards' ? { ...n, cmsList: true } : n.id === 'body' ? { ...n, cmsSlot: true } : n));
    expect(suggestPatterns(docOf(marked), marked).map((x) => x.kind)).toEqual(['variant']);
  });

  it('publishes a list: the first part is the item, every part a sample item', () => {
    const nodes = base.map((n) => (n.id === 'cards' ? { ...n, cmsList: true } : n));
    const lib = build(nodes, 'grid');
    const list = lib.fields.find((f) => f.type === 'list')!;
    expect(list.key).toBe('cards');
    expect(list.itemFields!.map((f) => [f.key, f.type])).toEqual([['photo', 'image'], ['title', 'text']]);
    expect(list.items).toEqual([
      { photo: { default: 'Photo', assetId: 'a1' }, title: { default: 'Primary care' } },
      { photo: { default: 'Photo', assetId: 'a2' }, title: { default: 'Cardiology' } },
      { photo: { default: 'Photo', assetId: 'a3' }, title: { default: 'Pediatrics' } },
    ]);
    expect(lib.html).toMatch(/<div class="atl-card-grid__cards">\n\s+\{\{each:cards\}\}\n\s+<div class="atl-card-grid__card-1">[\s\S]*\{\{text:title\}\}[\s\S]*\{\{end:cards\}\}\n\s+<\/div>/);
    expect(lib.html).not.toContain('Cardiology');
    expect(lib.html).not.toContain('card-2');
    expect(lib.fields.map((f) => f.key)).toEqual(['heading', 'cards']);
    expect(lib.assets).toEqual(['a1', 'a2', 'a3']);
  });

  it('publishes a slot, and a variant set as one component', () => {
    const lib = build(base.map((n) => (n.id === 'body' ? { ...n, cmsSlot: true } : n)), 'grid');
    expect(lib.slots).toEqual([{ key: 'content', name: 'Content', layer: 'Content' }]);
    expect(lib.html).toContain('<div class="atl-card-grid__content">{{slot:content}}</div>');
    const set = mergeVariants('Button', [{ name: 'Primary', def: build(base, 'b1') }, { name: 'Ghost', def: build(base, 'b2') }]);
    expect(set.id).toBe('set-button');
    expect(set.variants!.map((v) => [v.key, v.name])).toEqual([['primary', 'Primary'], ['ghost', 'Ghost']]);
    expect(set.html).toBe(set.variants![0].html);
    expect(set.css).toContain('atl-button-ghost');
    expect(set.fields.filter((f) => f.key === 'label')).toHaveLength(1);
  });
});
