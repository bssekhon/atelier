import { between, nBetween } from './fractional';
import { applyOps, DNode, inverseOps, Op } from './model';
import { Layout, walk } from './layout';
import { compact } from './store';

const mono = { width: (s: string) => s.length * 10 };

function docOf(nodes: DNode[]) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return {
    map,
    get: (id: string | undefined) => (id ? map.get(id) : undefined),
    children: (id: string) => [...map.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : 1)),
  };
}
const base = (): DNode[] => [{ id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' }];

describe('fractional keys', () => {
  it('match the server and stay ordered', () => {
    expect(between(null, null)).toBe('V');
    expect(between('V', null)).toBe('k');
    expect(between(null, 'V')).toBe('F');
    const ks = nBetween('a', 'b', 50);
    expect([...ks].sort()).toEqual(ks);
    expect(ks.every((k) => k > 'a' && k < 'b' && !k.endsWith('0'))).toBe(true);
  });
});

describe('ops', () => {
  it('apply all or nothing and invert', () => {
    const d = docOf(base());
    applyOps(d.map, [{ op: 'create', node: { id: 'f', type: 'frame', parent: 'p', key: 'V', w: 10 } }]);
    expect(() => applyOps(d.map, [{ op: 'set', id: 'f', props: { w: 20 } }, { op: 'create', node: { id: 'x', type: 'rect', parent: 'nope', key: 'V' } }])).toThrow();
    expect(d.map.get('f')!.w).toBe(10);
    const ops: Op[] = [{ op: 'create', node: { id: 'r', type: 'rect', parent: 'f', key: 'V' } }, { op: 'delete', id: 'f' }];
    const inv = inverseOps(d.map, ops);
    applyOps(d.map, ops);
    expect(d.map.has('f')).toBe(false);
    applyOps(d.map, inv);
    expect(d.map.has('f')).toBe(true);
    expect(d.map.has('r')).toBe(false);
  });
  it('compacts consecutive sets', () => {
    expect(compact([{ op: 'set', id: 'a', props: { x: 1 } }, { op: 'set', id: 'a', props: { y: 2, x: 3 } }])).toEqual([{ op: 'set', id: 'a', props: { x: 3, y: 2 } }]);
  });
  it('keep instances out of their own component', () => {
    const d = docOf([...base(), { id: 'c', type: 'component', parent: 'p', key: 'V' }, { id: 'f', type: 'frame', parent: 'p', key: 'k' }, { id: 'i', type: 'instance', parent: 'f', key: 'V', componentId: 'c' }]);
    expect(() => applyOps(d.map, [{ op: 'move', id: 'f', parent: 'c', key: 'V' }])).toThrow(/own component/);
  });
});

describe('layout', () => {
  it('lays out rows with gap, padding, hug and fill', () => {
    const d = docOf([...base(),
      { id: 'f', type: 'frame', parent: 'p', key: 'V', x: 0, y: 0, w: 300, h: 100, layout: 'row', gap: 10, padL: 5, padR: 5, padT: 5, padB: 5, align: 'center', sizeY: 'hug' },
      { id: 'a', type: 'rect', parent: 'f', key: 'V', w: 50, h: 20 },
      { id: 'b', type: 'rect', parent: 'f', key: 'k', w: 10, h: 40, sizeX: 'fill' },
      { id: 't', type: 'text', parent: 'f', key: 'z', text: 'hello', fontSize: 10, lineHeight: 1 },
    ]);
    const L = new Layout(d, mono);
    L.page('p');
    const f = L.boxes.get('f')!, a = L.boxes.get('a')!, b = L.boxes.get('b')!, t = L.boxes.get('t')!;
    expect(f.h).toBe(50);
    expect([a.x, a.y]).toEqual([5, 15]);
    expect(t.w).toBe(50);
    expect(b.w).toBe(300 - 10 - 50 - 50 - 20);
    expect(t.x).toBe(300 - 5 - 50);
  });
  it('draws instances with overrides and variables in the frame mode', () => {
    const d = docOf([...base(),
      { id: 'col', type: 'collection', parent: 'root', key: 'k', modeList: [{ id: 'l', name: 'Light' }, { id: 'd', name: 'Dark' }] },
      { id: 'bg', type: 'variable', parent: 'col', key: 'V', kind: 'color', values: { l: '#fff', d: '#000' } },
      { id: 'c', type: 'component', parent: 'p', key: 'V', w: 100, h: 40, vars: { fill: 'bg' } },
      { id: 'lbl', type: 'text', parent: 'c', key: 'V', text: 'Button', x: 10, y: 10 },
      { id: 'f', type: 'frame', parent: 'p', key: 'k', w: 400, h: 400, modes: { col: 'd' } },
      { id: 'i', type: 'instance', parent: 'f', key: 'V', componentId: 'c', x: 20, y: 30, w: 100, h: 40, overrides: { lbl: { text: 'OK' } } },
    ]);
    const L = new Layout(d, mono);
    L.page('p');
    expect(L.boxes.get('c')!.node.fill?.color).toBe('#fff');
    expect(L.boxes.get('i')!.node.fill?.color).toBe('#000');
    const inner = L.boxes.get('i/lbl')!;
    expect(inner.node.text).toBe('OK');
    expect([inner.x, inner.y, inner.real]).toEqual([30, 40, false]);
    expect([...walk(L.page('p'))].length).toBe(5);
  });
  it('applies overrides to layers deep inside an instance, and through nested instances', () => {
    const d = docOf([...base(),
      { id: 'b', type: 'component', parent: 'p', key: 'F', w: 50, h: 20 },
      { id: 'bl', type: 'text', parent: 'b', key: 'V', text: 'Go' },
      { id: 'c', type: 'component', parent: 'p', key: 'V', w: 100, h: 40 },
      { id: 'box', type: 'frame', parent: 'c', key: 'V', w: 80, h: 30 },
      { id: 'deep', type: 'text', parent: 'box', key: 'V', text: 'A' },
      { id: 'nb', type: 'instance', parent: 'box', key: 'k', componentId: 'b', w: 50, h: 20 },
      { id: 'i', type: 'instance', parent: 'p', key: 'k', componentId: 'c', w: 100, h: 40, overrides: { 'box/deep': { text: 'B' }, 'box/nb/bl': { text: 'Stop' } } },
    ]);
    const L = new Layout(d, mono);
    L.page('p');
    expect(L.boxes.get('i/box/deep')!.node.text).toBe('B');
    expect(L.boxes.get('i/box/nb/bl')!.node.text).toBe('Stop');
    expect(L.boxes.get('c')).toBeDefined();
  });
  it('sizes a hugging column by the width a row gives it', () => {
    const d = docOf([...base(),
      { id: 'r', type: 'frame', parent: 'p', key: 'V', w: 200, h: 10, layout: 'row', sizeY: 'hug' },
      { id: 'c', type: 'frame', parent: 'r', key: 'V', w: 400, h: 10, layout: 'column', sizeX: 'fill', sizeY: 'hug' },
      { id: 't', type: 'text', parent: 'c', key: 'V', text: 'aaa bbb ccc ddd eee fff', textSize: 'auto-height', sizeX: 'fill', w: 400, fontSize: 10, lineHeight: 1 },
    ]);
    const L = new Layout(d, mono);
    L.page('p');
    expect(L.boxes.get('t')!.lines!.length).toBe(2);
    expect(L.boxes.get('c')!.h).toBe(L.boxes.get('t')!.h);
    expect(L.boxes.get('r')!.h).toBe(L.boxes.get('c')!.h);
  });
  it('wraps text at its width', () => {
    const d = docOf([...base(), { id: 't', type: 'text', parent: 'p', key: 'V', text: 'aaa bbb ccc', textSize: 'auto-height', w: 65, fontSize: 10, lineHeight: 1 }]);
    const L = new Layout(d, mono);
    L.page('p');
    expect(L.boxes.get('t')!.lines!.map((l) => l.text)).toEqual(['aaa', 'bbb', 'ccc']);
    expect(L.boxes.get('t')!.h).toBe(30);
  });
});
