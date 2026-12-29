import { Layout } from './layout';
import { buildTokens, siteView } from './library';
import { partOf, type DNode } from './model';

const mono = { width: (s: string) => s.length * 8 };
function docOf(nodes: DNode[]) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => [...map.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : 1)) };
}

describe('multi-site files', () => {
  const nodes: DNode[] = [
    { id: 'root', type: 'root' },
    { id: 'shared', type: 'page', parent: 'root', key: 'V' },
    { id: 'acmePage', type: 'page', parent: 'root', key: 'W', site: 'acme' },
    { id: 'acme', type: 'site', parent: 'root', key: 'X', siteKey: 'acme', name: 'Acme', tokens: { v1: { m1: '#ff0000' } }, modes: { col: 'm2' } },
    { id: 'col', type: 'collection', parent: 'root', key: 'k', name: 'Brand', modeList: [{ id: 'm1', name: 'Default' }, { id: 'm2', name: 'Dark' }] },
    { id: 'v1', type: 'variable', parent: 'col', key: 'V', name: 'primary', kind: 'color', values: { m1: '#003366', m2: '#000000' } },
    { id: 'a', type: 'rect', parent: 'shared', key: 'V', w: 10, h: 10, fill: { color: '#fff' }, vars: { fill: 'v1' } },
    { id: 'b', type: 'rect', parent: 'acmePage', key: 'V', w: 10, h: 10, fill: { color: '#fff' }, vars: { fill: 'v1' } },
    { id: 'c', type: 'rect', parent: 'acmePage', key: 'W', w: 10, h: 10, fill: { color: '#fff' }, vars: { fill: 'v1' }, modes: { col: 'm1' } },
  ];
  const d = docOf(nodes);

  it('knows which part a node belongs to', () => {
    expect(partOf(d.get, 'a')).toBe('shared');
    expect(partOf(d.get, 'b')).toBe('acme');
    expect(partOf(d.get, 'acme')).toBe('acme');
    expect(partOf(d.get, 'v1')).toBe('shared');
  });

  it("draws a site's pages with its own values and default modes", () => {
    const L = new Layout(d, mono);
    expect(L.page('shared')[0].node.fill?.color).toBe('#003366');
    // Acme uses the Dark mode by default (no override there), and its own red where a frame picks Default.
    const [b, c] = L.page('acmePage');
    expect(b.node.fill?.color).toBe('#000000');
    expect(c.node.fill?.color).toBe('#ff0000');
  });

  it("publishes each site's tokens with its overrides and its mode first", () => {
    const view = siteView(d, d.get('acme')!);
    const t = buildTokens(view, [view.get('col')!]);
    expect(t.collections[0].modes[0].name).toBe('Dark');
    expect(t.collections[0].variables[0].values).toEqual({ dark: '#000000', default: '#ff0000' });
    expect(buildTokens(d, [d.get('col')!]).collections[0].variables[0].values.default).toBe('#003366');
  });
});
