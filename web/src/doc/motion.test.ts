import { describe, expect, it } from 'vitest';
import { toHtml, toReact } from './export';
import { Layout } from './layout';
import { buildComponent } from './library';
import { applyOps, type DNode } from './model';
import { checkMotion, MOTION_ATTR, motionAttr, poseAt } from './motion';

const mono = { width: (s: string) => s.length * 8 };
const docOf = (nodes: DNode[]) => {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => nodes.filter((n) => n.parent === id) };
};

describe('motion', () => {
  it('is names and numbers, checked like the server checks it', () => {
    expect(checkMotion({ appear: { on: 'view', opacity: 0, y: 24, duration: 500, ease: 'spring' }, hover: { scale: 1.05, y: -2 }, press: { scale: 0.97 } })).toBeNull();
    expect(checkMotion({ appear: { opacity: 0 } })).toMatch(/says when/);
    expect(checkMotion({ appear: { on: 'view', opacity: 2 } })).toMatch(/0 to 1/);
    expect(checkMotion({ hover: { blur: 3 } })).toMatch(/can't have blur/);
    expect(checkMotion({ appear: { on: 'view', ease: 'url(x)' } })).toMatch(/easing/);
    expect(checkMotion({ script: {} })).toMatch(/can't have script/);
    const nodes = new Map<string, DNode>([['root', { id: 'root', type: 'root' }], ['p', { id: 'p', type: 'page', parent: 'root', key: 'V' }]]);
    expect(() => applyOps(nodes, [{ op: 'create', node: { id: 'r', type: 'rect', parent: 'p', key: 'V', motion: { appear: { on: 'sometimes' } } as never } }])).toThrow(/load, view or repeat/);
  });

  it('becomes a data-motion attribute, and plays from its start to the design', () => {
    const a = motionAttr({ appear: { on: 'view', opacity: 0, y: 24, duration: 600, delay: 100, ease: 'out' }, hover: { scale: 1.05, y: -2 }, press: { scale: 0.97, duration: 120 } });
    expect(a).toBe('appear=view o=0 y=24 t=600 d=100 e=out h.y=-2 h.s=1.05 p.s=0.97 p.t=120');
    expect(MOTION_ATTR.test(a!)).toBe(true);
    expect(MOTION_ATTR.test('appear=view onload=x')).toBe(false);
    const m = { appear: { on: 'load' as const, opacity: 0, y: 20, duration: 400, ease: 'linear' as const } };
    expect(poseAt(m, null)).toMatchObject({ opacity: 0, y: 20 });
    expect(poseAt(m, 200)).toMatchObject({ opacity: 0.5, y: 10 });
    expect(poseAt(m, 400)).toMatchObject({ opacity: 1, y: 0 });
    expect(poseAt({ hover: { scale: 1.1 } }, null, 0.5).scale).toBeCloseTo(1.05);
  });

  it('goes into code, exports and the library', () => {
    const nodes: DNode[] = [
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
      { id: 'c', type: 'component', parent: 'p', key: 'V', name: 'Card', w: 300, h: 100, fill: { color: '#ffffff' }, motion: { appear: { on: 'view', opacity: 0, y: 24, duration: 500 }, hover: { y: -4 } } },
      { id: 't', type: 'text', parent: 'c', key: 'V', name: 'Title', text: 'Hello', motion: { appear: { on: 'load', opacity: 0, delay: 200 } } },
    ];
    const d = docOf(nodes);
    const L = new Layout(d, mono);
    L.page('p');
    const c = L.boxes.get('c')!;
    const html = toHtml(d, c, 'https://atelier.test');
    expect(html[0].content).toContain('<div class="card" data-motion="appear=view o=0 y=24 t=500 h.y=-4">');
    expect(html[0].content).toContain('import { startMotion } from \'./motion.js\'');
    expect(html.find((f) => f.name === 'motion.js')!.content).toContain("from 'https://cdn.jsdelivr.net/npm/motion@15/+esm'");
    const react = toReact(d, L, c, 'https://atelier.test');
    expect(react[0].content).toContain('useDesignMotion();');
    expect(react[0].content).toContain('data-motion="appear=load o=0 d=200"');
    expect(react.find((f) => f.name === 'motion-runtime.js')!.content).toContain("from 'motion'");
    const lib = buildComponent(d, c);
    expect(lib.html).toContain('data-motion="appear=view o=0 y=24 t=500 h.y=-4"');
    // Nothing moves: no runtime.
    const still = docOf(nodes.map((n) => ({ ...n, motion: undefined })));
    const L2 = new Layout(still, mono);
    L2.page('p');
    expect(toHtml(still, L2.boxes.get('c')!, 'https://atelier.test').some((f) => f.name === 'motion.js')).toBe(false);
  });
});
