import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { Layout } from './layout';
import { buildComponent } from './library';
import type { DNode } from './model';
import { flatten, fromAnchors, fromRings, normalize, parsePath, pathBounds, PATH_CHARS, toAnchors, toPathData, transformSegs } from './path';

const mono = { width: (s: string) => s.length * 8 };

describe('vector paths', () => {
  it('reads every SVG command as moves, lines, cubics and closes', () => {
    const segs = parsePath('M10 10 h20 v20 H10 z m5 5 q5 -5 10 0 t10 0 s5 5 10 0 a5 5 0 0 1 10 0');
    expect(segs.every((s) => 'MLCZ'.includes(s.t))).toBe(true);
    expect(segs[0]).toEqual({ t: 'M', x: 10, y: 10 });
    expect(segs[1]).toEqual({ t: 'L', x: 30, y: 10 });
    const b = pathBounds(segs)!;
    expect(b.x).toBe(10);
    expect(b.y).toBeCloseTo(10);
    expect(b.x + b.w).toBeCloseTo(55);
  });

  it('accepts numbers written tightly and rejects anything else', () => {
    expect(parsePath('M1.5.5L-2e1,3')).toEqual([{ t: 'M', x: 1.5, y: 0.5 }, { t: 'L', x: -20, y: 3 }]);
    expect(PATH_CHARS.test('M0 0 L1 1 Z')).toBe(true);
    expect(PATH_CHARS.test('M0 0 url(#x)')).toBe(false);
  });

  it('normalizes to its own box and moves and scales exactly', () => {
    const n = normalize(parsePath('M100 50 L140 50 L140 90 Z'))!;
    expect(n).toMatchObject({ x: 100, y: 50, w: 40, h: 40 });
    expect(n.path.startsWith('M0 0')).toBe(true);
    const moved = toPathData(transformSegs(parsePath(n.path), [2, 0, 0, 2, 5, 5]));
    expect(moved).toBe('M5 5L85 5L85 85Z');
  });

  it('round-trips points with handles, so editing changes only the point moved', () => {
    const d = 'M0 0 C10 0 20 10 20 20 L0 20 Z';
    const subs = toAnchors(parsePath(d));
    expect(subs).toHaveLength(1);
    expect(subs[0].closed).toBe(true);
    expect(subs[0].anchors[0].out).toEqual({ x: 10, y: 0 });
    subs[0].anchors[2].x = -5;
    const again = toPathData(fromAnchors(subs));
    expect(again).toContain('C10 0 20 10 20 20');
    expect(again).toContain('L-5 20');
  });

  it('combines shapes as polygons (union of two overlapping squares)', () => {
    const sq = (x: number) => flatten(parsePath(`M${x} 0 L${x + 10} 0 L${x + 10} 10 L${x} 10 Z`), 0.2)[0].map((p) => [p.x, p.y] as [number, number]);
    const a = sq(0), b = sq(5);
    const u = polygonClipping.union([[...a, a[0]]], [[...b, b[0]]]);
    const rings = u.flatMap((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))));
    const box = pathBounds(fromRings(rings))!;
    expect(box).toEqual({ x: 0, y: 0, w: 15, h: 10 });
  });
});

describe('vectors in a published component', () => {
  it('become inline SVG with their colours in CSS', () => {
    const nodes: DNode[] = [
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'V' },
      { id: 'c', type: 'component', parent: 'p', key: 'V', name: 'Icon row', w: 100, h: 40, layout: 'row', gap: 8 },
      { id: 'v', type: 'vector', parent: 'c', key: 'V', name: 'Check', w: 24, h: 24, vw: 24, vh: 24, path: 'M2 12 L9 19 L22 4', stroke: { color: '#0b3d5c', width: 2 }, strokeCap: 'round', fillRule: 'evenodd' },
    ];
    const map = new Map(nodes.map((n) => [n.id, n]));
    const d = { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => nodes.filter((n) => n.parent === id) };
    const L = new Layout(d, mono);
    L.page('p');
    const lib = buildComponent(d, L.boxes.get('c')!);
    expect(lib.html).toMatch(/<svg class="[^"]+" viewBox="0 0 24 24" preserveaspectratio="none" aria-hidden="true" focusable="false"><path class="[^"]+-p" d="[^"]+" fill-rule="evenodd"><\/path><\/svg>/);
    expect(lib.css).toMatch(/-p \{[^}]*fill: none;[^}]*stroke: #0b3d5c;[^}]*stroke-linecap: round;[^}]*vector-effect: non-scaling-stroke/);
  });
});
