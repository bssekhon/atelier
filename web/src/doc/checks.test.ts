import { describe, expect, it } from 'vitest';
import { contrastRatio, parseColour, runChecks } from './checks';
import type { DNode } from './model';

const mono = { width: (s: string) => s.length * 8 };
function docOf(nodes: DNode[]) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { get: (id: string | undefined) => (id ? map.get(id) : undefined), children: (id: string) => [...map.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : 1)) };
}

const tokens: DNode[] = [
  { id: 'col', type: 'collection', parent: 'root', key: 'Z', name: 'Tokens', modeList: [{ id: 'm1', name: 'Default' }] },
  { id: 'brand', type: 'variable', parent: 'col', key: 'A', name: 'Colour/Brand', kind: 'color', values: { m1: '#0b3d5c' } },
  { id: 'white', type: 'variable', parent: 'col', key: 'B', name: 'Colour/White', kind: 'color', values: { m1: '#ffffff' } },
  { id: 'body', type: 'variable', parent: 'col', key: 'C', name: 'Text size/Body', kind: 'number', values: { m1: 16 } },
  { id: 's16', type: 'variable', parent: 'col', key: 'D', name: 'Space/16', kind: 'number', values: { m1: 16 } },
];

describe('design checks', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 1);
    expect(contrastRatio([119, 119, 119], [255, 255, 255])).toBeCloseTo(4.48, 1);
    expect(parseColour('#0b3d5c80')).toEqual([11, 61, 92, 128 / 255]);
  });

  it('finds unbound values with fixes, low contrast, tiny text and empty images', () => {
    const doc = docOf([
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'A', name: 'Home' },
      { id: 'f', type: 'frame', parent: 'p', key: 'A', name: 'Hero', x: 0, y: 0, w: 600, h: 400, fill: { color: '#0B3D5C' }, layout: 'column', gap: 16 },
      { id: 't1', type: 'text', parent: 'f', key: 'A', name: 'Title', text: 'Hello', fontSize: 16, fill: { color: '#ffffff' }, vars: { fill: 'white', fontSize: 'body' } },
      { id: 't2', type: 'text', parent: 'f', key: 'B', name: 'Faint', text: 'Hard to read', fontSize: 15, fill: { color: '#1f4a66' } },
      { id: 't3', type: 'text', parent: 'f', key: 'C', name: 'Legal', text: 'Small print', fontSize: 10, fill: { color: '#ffffff' } },
      { id: 'img', type: 'image', parent: 'f', key: 'D', name: 'Photo', w: 100, h: 100 },
      // Over a picture: contrast isn't judged.
      { id: 'g', type: 'frame', parent: 'p', key: 'B', name: 'Banner', x: 0, y: 500, w: 600, h: 200 },
      { id: 'gi', type: 'image', parent: 'g', key: 'A', name: 'Background', x: 0, y: 0, w: 600, h: 200, assetId: 'a1', absolute: true },
      { id: 'gt', type: 'text', parent: 'g', key: 'B', name: 'On photo', text: 'Over a photo', x: 20, y: 20, fontSize: 16, fill: { color: '#ffffff' } },
      ...tokens,
    ]);
    const issues = runChecks(doc, mono);
    const of = (id: string) => issues.filter((i) => i.id === id).map((i) => i.kind);

    // The frame's fill has a variable with that value (any case); its gap too.
    const fill = issues.find((i) => i.id === 'f' && i.kind === 'colour')!;
    expect(fill.fix).toEqual({ prop: 'fill', varId: 'brand', varName: 'Colour/Brand' });
    expect(issues.find((i) => i.id === 'f' && i.kind === 'size')!.fix?.varId).toBe('s16');
    // Bound layers are fine.
    expect(of('t1')).toEqual([]);
    // Dark text on the dark hero: low contrast, an off-palette colour and an off-scale size (no fix).
    expect(of('t2').sort()).toEqual(['colour', 'contrast', 'size']);
    expect(issues.find((i) => i.id === 't2' && i.kind === 'size')!.fix).toBeUndefined();
    expect(issues.find((i) => i.id === 't2' && i.kind === 'size')!.text).toContain('nearest: Text size/Body');
    expect(of('t3')).toContain('small-text');
    expect(of('img')).toEqual(['empty-image']);
    expect(of('gt').filter((k) => k === 'contrast')).toEqual([]);
    // Serious ones first.
    expect(issues[0].kind).toBe('contrast');
  });

  it('checks text drawn through instances with their overrides, and leaves linked library pages alone', () => {
    const doc = docOf([
      { id: 'root', type: 'root' }, { id: 'p', type: 'page', parent: 'root', key: 'A' },
      { id: 'c', type: 'component', parent: 'p', key: 'A', name: 'Badge', x: 0, y: 0, w: 100, h: 30, fill: { color: '#ffffff' } },
      { id: 'ct', type: 'text', parent: 'c', key: 'A', name: 'Label', text: 'New', fill: { color: '#111111' }, fontSize: 14 },
      { id: 'i', type: 'instance', parent: 'p', key: 'B', componentId: 'c', x: 0, y: 100, w: 100, h: 30, overrides: { ct: { fill: { color: '#eeeeee' } } } },
      { id: 'lib', type: 'page', parent: 'root', key: 'B', library: { fileId: 'x', name: 'Lib' } },
      { id: 'lt', type: 'text', parent: 'lib', key: 'A', text: 'tiny', fontSize: 8 },
    ]);
    const issues = runChecks(doc, mono);
    expect(issues.filter((i) => i.kind === 'contrast').map((i) => i.id)).toEqual(['i/ct']);
    expect(issues.find((i) => i.id === 'i/ct')!.nodeId).toBeNull();
    expect(issues.some((i) => i.pageId === 'lib')).toBe(false);
  });
});
