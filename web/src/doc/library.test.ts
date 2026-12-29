import { Layout } from './layout';
import { buildComponent, buildTokens } from './library';
import type { DNode } from './model';

const mono = { width: (s: string) => s.length * 8 };
function docOf(nodes: DNode[]) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => [...map.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : 1)) };
}

describe('published library', () => {
  const nodes: DNode[] = [
    { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
    { id: 'col', type: 'collection', parent: 'root', key: 'k', name: 'Brand', modeList: [{ id: 'm1', name: 'Default' }, { id: 'm2', name: 'High contrast' }] },
    { id: 'v1', type: 'variable', parent: 'col', key: 'V', name: 'primary', kind: 'color', values: { m1: '#003366', m2: '#000000' } },
    { id: 'btn', type: 'component', parent: 'p', key: 'F', name: 'Button / Primary', w: 100, h: 40, layout: 'row', sizeX: 'hug', sizeY: 'hug', fill: { color: '#003366' }, vars: { fill: 'v1' } },
    { id: 'bl', type: 'text', parent: 'btn', key: 'V', name: 'Label', text: 'Go' },
    { id: 'card', type: 'component', parent: 'p', key: 'V', name: 'Story card', w: 300, h: 200, layout: 'column', sizeY: 'hug', description: 'A story' },
    { id: 'pic', type: 'image', parent: 'card', key: 'F', name: 'Photo', w: 300, h: 100, assetId: 'a1' },
    { id: 'title', type: 'text', parent: 'card', key: 'V', name: 'Title', text: 'Hello <world>', textSize: 'auto-height', w: 300, sizeX: 'fill' },
    { id: 'fixed', type: 'text', parent: 'card', key: 'X', name: 'Badge', text: 'NEW', cmsType: 'none' },
    { id: 'cta', type: 'instance', parent: 'card', key: 'k', name: 'Read more', componentId: 'btn', w: 100, h: 40, sizeX: 'hug', sizeY: 'hug', overrides: { bl: { text: 'Read' } } },
  ];
  const d = docOf(nodes);
  const L = new Layout(d, mono);
  L.page('p');
  const lib = buildComponent(d, L.boxes.get('card')!);

  it('turns texts, images and buttons into content fields with slots', () => {
    expect(lib.fields.map((f) => [f.key, f.type, f.default])).toEqual([
      ['photo', 'image', 'Photo'], ['title', 'text', 'Hello <world>'], ['read-more-url', 'link', ''], ['label', 'text', 'Read'],
    ]);
    expect(lib.html).toContain('<img class="atl-story-card__photo" src="{{src:photo}}" alt="{{alt:photo}}">');
    expect(lib.html).toContain('{{text:title}}');
    expect(lib.html).toContain('<a class="atl-story-card__read-more" href="{{href:read-more-url}}">');
    expect(lib.html).toContain('>NEW</p>');
    expect(lib.html).not.toContain('<world>');
    expect(lib.assets).toEqual(['a1']);
    expect(lib.description).toBe('A story');
  });
  it('names fields after the text when the layer has no name of its own, and makes button components links', () => {
    const b = buildComponent(d, L.boxes.get('btn')!);
    expect(b.html).toMatch(/^<a class="atl-button-primary" href="\{\{href:button-primary-url\}\}">/);
    const d2 = docOf([...nodes, { id: 't9', type: 'text', parent: 'card', key: 'z', name: 'Text 4', text: 'Make an appointment today please' }]);
    const L2 = new Layout(d2, mono);
    L2.page('p');
    expect(buildComponent(d2, L2.boxes.get('card')!).fields.map((f) => f.name)).toContain('Make an appointment today');
  });
  it('makes the root fluid and keeps token references in CSS', () => {
    expect(lib.css).toMatch(/\.atl-story-card \{[^}]*width: 100%;[^}]*max-width: 300px;/);
    expect(lib.css).toContain('var(--brand-primary)');
  });
  it('exports tokens with values per mode', () => {
    const t = buildTokens(d, [d.get('col')!]);
    expect(t.collections[0].variables[0]).toMatchObject({ name: 'primary', cssVar: '--brand-primary', values: { default: '#003366', 'high-contrast': '#000000' } });
    expect(t.css).toContain('[data-brand="high-contrast"]');
  });
});
