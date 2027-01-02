import { describe, expect, it } from 'vitest';
import { toHtml, toSvg } from './export';
import { Layout } from './layout';
import { buildComponent, richHtml } from './library';
import { applyOps, type DNode } from './model';
import { applyStyle, checkRuns, normalizeRuns, shiftRuns, styleOver } from './runs';
import { smartFrame } from './smart';

const mono = { width: (s: string, font: string) => s.length * (/^(italic )?700 /.test(font) ? 10 : 8) };
const docOf = (nodes: DNode[]) => {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => nodes.filter((n) => n.parent === id) };
};

describe('mixed text styles', () => {
  it('styles part of a text, and merges and clears runs', () => {
    let runs = applyStyle([], 11, 0, 5, { fontWeight: 700 });
    expect(runs).toEqual([{ start: 0, end: 5, fontWeight: 700 }]);
    runs = applyStyle(runs, 11, 5, 11, { fontWeight: 700 });
    expect(runs).toEqual([{ start: 0, end: 11, fontWeight: 700 }]);
    runs = applyStyle(runs, 11, 3, 8, { color: '#ff0000' });
    expect(runs).toEqual([{ start: 0, end: 3, fontWeight: 700 }, { start: 3, end: 8, fontWeight: 700, color: '#ff0000' }, { start: 8, end: 11, fontWeight: 700 }]);
    runs = applyStyle(runs, 11, 0, 11, { fontWeight: undefined, color: undefined });
    expect(runs).toEqual([]);
    expect(normalizeRuns([{ start: 4, end: 2, italic: true }, { start: 0, end: 50, underline: true }], 10)).toEqual([{ start: 0, end: 10, underline: true }]);
  });

  it('moves runs through typing and deleting', () => {
    const runs = [{ start: 6, end: 11, fontWeight: 700 }];
    // Typing inside a bold word makes the new letters bold; typing before it moves it along.
    expect(shiftRuns(runs, 'Hello world', 'Hello woXrld')).toEqual([{ start: 6, end: 12, fontWeight: 700 }]);
    expect(shiftRuns(runs, 'Hello world', 'Oh Hello world')).toEqual([{ start: 9, end: 14, fontWeight: 700 }]);
    // Typing at the end of a bold word continues it; deleting it removes the run.
    expect(shiftRuns(runs, 'Hello world', 'Hello world!')).toEqual([{ start: 6, end: 12, fontWeight: 700 }]);
    expect(shiftRuns(runs, 'Hello world', 'Hello ')).toEqual([]);
  });

  it('knows the style over a selection', () => {
    const n: DNode = { id: 't', type: 'text', text: 'Hello world', fill: { color: '#111111' } };
    const s = styleOver(n, [{ start: 0, end: 5, fontWeight: 700 }], 0, 5);
    expect(s).toMatchObject({ bold: true, italic: false, color: '#111111' });
    expect(styleOver(n, [{ start: 0, end: 5, fontWeight: 700 }], 0, 8).bold).toBe(false);
  });

  it('accepts only safe runs (colours and links reach published markup)', () => {
    expect(checkRuns([{ start: 0, end: 3, href: 'https://example.com/a?b=c', color: '#ff000080' }])).toBeNull();
    expect(checkRuns([{ start: 0, end: 3, href: 'javascript:alert(1)' }])).toMatch(/link/);
    expect(checkRuns([{ start: 0, end: 3, color: 'red;background:url(x)' }])).toMatch(/colour/);
    expect(checkRuns([{ start: 0, end: 3, onclick: 'x' }])).toMatch(/can't have onclick/);
    const nodes = new Map<string, DNode>([['root', { id: 'root', type: 'root' }], ['p', { id: 'p', type: 'page', parent: 'root', key: 'V' }]]);
    expect(() => applyOps(nodes, [{ op: 'create', node: { id: 't', type: 'text', parent: 'p', key: 'V', text: 'x', runs: [{ start: 0, end: 1, href: 'data:x' }] } }])).toThrow(/link/);
  });

  it('wraps and measures with each run\'s font, and exports runs', () => {
    const nodes: DNode[] = [
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
      { id: 'c', type: 'component', parent: 'p', key: 'V', name: 'Card', w: 300, h: 100 },
      { id: 't', type: 'text', parent: 'c', key: 'V', name: 'Body', text: 'Read the guide today', fill: { color: '#222222' }, runs: [{ start: 9, end: 14, fontWeight: 700, href: 'https://example.com/guide' }, { start: 15, end: 20, italic: true, color: '#cc0000' }] },
    ];
    const d = docOf(nodes);
    const L = new Layout(d, mono);
    L.page('p');
    const t = L.boxes.get('t')!;
    expect(t.w).toBe(15 * 8 + 5 * 10);   // the bold word is wider
    expect(t.lines![0].start).toBe(0);
    const html = toHtml(d, L.boxes.get('c')!, 'https://atelier.test');
    expect(html[0].content).toContain('Read the <a class="body-r1" href="https://example.com/guide">guide</a> <span class="body-r2">today</span>');
    expect(html[1].content).toMatch(/\.body-r1 \{\n  font-weight: 700;\n  text-decoration: none;\n  color: inherit;\n\}/);
    expect(html[1].content).toMatch(/\.body-r2 \{\n  font-style: italic;\n  color: #cc0000;\n\}/);
    expect(toSvg(L.boxes.get('c')!)).toContain('<tspan font-weight="700">guide</tspan> <tspan font-style="italic" fill="#cc0000">today</tspan>');
    // In the library: a rich text field keeps the bold, italics and link.
    const lib = buildComponent(d, L.boxes.get('c')!);
    expect(lib.fields[0]).toMatchObject({ type: 'rich', default: 'Read the <a href="https://example.com/guide"><strong>guide</strong></a> <em>today</em>' });
    expect(lib.html).toMatch(/<div class="atl-card__body">\{\{rich:[a-z-]+\}\}<\/div>/);
    expect(richHtml({ ...nodes[3], text: 'a\nb', runs: [] })).toBe('a<br>b');
    // A fixed text keeps its look, and its link becomes a link field.
    const fixed = buildComponent(docOf(nodes.map((n) => (n.id === 't' ? { ...n, cmsType: 'none' as const } : n))), new Layout(docOf(nodes.map((n) => (n.id === 't' ? { ...n, cmsType: 'none' as const } : n))), mono).page('p')[0]);
    expect(fixed.html).toMatch(/<a class="atl-card__body-r1" href="\{\{href:[a-z-]+\}\}">guide<\/a>/);
    expect(fixed.fields.find((f) => f.type === 'link')?.default).toBe('https://example.com/guide');
  });
});

describe('masks', () => {
  const nodes: DNode[] = [
    { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
    { id: 'f', type: 'frame', parent: 'p', key: 'V', name: 'Avatar', x: 0, y: 0, w: 100, h: 100 },
    { id: 'm', type: 'ellipse', parent: 'f', key: 'V', name: 'Circle', x: 10, y: 10, w: 80, h: 80, fill: { color: '#000000' }, mask: true },
    { id: 'i', type: 'rect', parent: 'f', key: 'W', name: 'Photo', x: 0, y: 0, w: 100, h: 100, fill: { color: '#3366cc' } },
  ];
  it('clips the layers above a mask and leaves the mask out', () => {
    const d = docOf(nodes);
    const L = new Layout(d, mono);
    L.page('p');
    const f = L.boxes.get('f')!;
    const [html, css] = toHtml(d, f, 'https://atelier.test');
    expect(html.content).not.toContain('circle');
    expect(css.content).toMatch(/\.photo \{[^}]*clip-path: path\('M10 50A40 40 0 1 0 90 50A40 40 0 1 0 10 50Z'\)/);
    const svg = toSvg(f);
    expect(svg).toMatch(/<clipPath id="mask\d+"><path d="M10 50A40 40 0 1 0 90 50A40 40 0 1 0 10 50Z"\/><\/clipPath>/);
    expect(svg).toMatch(/<g clip-path="url\(#mask\d+\)"><g><rect/);
  });
});

describe('smart animate', () => {
  it('moves, resizes and recolours layers with the same name, and fades the rest', () => {
    const a: DNode[] = [
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
      { id: 'f1', type: 'frame', parent: 'p', key: 'V', name: 'Closed', x: 0, y: 0, w: 200, h: 200 },
      { id: 'k1', type: 'rect', parent: 'f1', key: 'V', name: 'Knob', x: 0, y: 0, w: 20, h: 20, fill: { color: '#000000' } },
      { id: 'x1', type: 'rect', parent: 'f1', key: 'W', name: 'Only here', x: 50, y: 50, w: 10, h: 10 },
      { id: 'f2', type: 'frame', parent: 'p', key: 'W', name: 'Open', x: 300, y: 0, w: 200, h: 200 },
      { id: 'k2', type: 'rect', parent: 'f2', key: 'V', name: 'Knob', x: 100, y: 40, w: 40, h: 20, fill: { color: '#ffffff' } },
      { id: 'y2', type: 'rect', parent: 'f2', key: 'W', name: 'New', x: 10, y: 10, w: 10, h: 10 },
    ];
    const L = new Layout(docOf(a), mono);
    L.page('p');
    const mid = smartFrame(L.boxes.get('f1')!, L.boxes.get('f2')!, 0.5);
    const knob = mid.children.find((c) => c.node.name === 'Knob')!;
    expect(knob.x).toBe(300 + 50);
    expect(knob.y).toBe(20);
    expect(knob.w).toBe(30);
    expect(knob.node.fill!.color).toBe('#808080');
    expect(mid.children.find((c) => c.node.name === 'New')!.node.opacity).toBe(0.5);
    const gone = mid.children.find((c) => c.node.name === 'Only here')!;
    expect(gone.x).toBe(350);
    expect(gone.node.opacity).toBe(0.5);
  });
});
