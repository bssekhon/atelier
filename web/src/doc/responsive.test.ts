import { describe, expect, it } from 'vitest';
import { Layout } from './layout';
import { DocStore } from './store';
import { cssDiff, DEFAULT_BREAKPOINTS, mediaQuery } from './responsive';
import type { DNode } from './model';

const mono = { width: (t: string) => t.length * 8 };
// The store sends edits after a moment; tests don't need it to.
(globalThis as unknown as { window: unknown }).window ??= { setTimeout: () => 0, clearTimeout: () => {} };
const tablet = DEFAULT_BREAKPOINTS[0];

function doc(): DocStore {
  const s = new DocStore();
  const nodes: DNode[] = [
    { id: 'root', type: 'root' } as DNode,
    { id: 'p', type: 'page', parent: 'root', key: 'a' } as DNode,
    { id: 'hero', type: 'frame', parent: 'p', key: 'a', x: 0, y: 0, w: 1200, h: 400, responsive: true } as DNode,
    { id: 'logo', type: 'rect', parent: 'hero', key: 'a', x: 20, y: 20, w: 100, h: 40 } as DNode,
    { id: 'cta', type: 'rect', parent: 'hero', key: 'b', x: 1080, y: 20, w: 100, h: 40, constraintX: 'right' } as DNode,
    { id: 'bar', type: 'rect', parent: 'hero', key: 'c', x: 0, y: 380, w: 1200, h: 20, constraintX: 'stretch', constraintY: 'bottom' } as DNode,
    { id: 'mid', type: 'rect', parent: 'hero', key: 'd', x: 550, y: 100, w: 100, h: 100, constraintX: 'center' } as DNode,
    // A component and an instance of it made wider: constraints follow the instance's size.
    { id: 'card', type: 'component', parent: 'p', key: 'b', x: 0, y: 600, w: 200, h: 100 } as DNode,
    { id: 'tag', type: 'rect', parent: 'card', key: 'a', x: 170, y: 10, w: 20, h: 20, constraintX: 'right' } as DNode,
    { id: 'inst', type: 'instance', parent: 'p', key: 'c', componentId: 'card', x: 0, y: 800, w: 300, h: 100 } as DNode,
  ];
  s.load(nodes, 1);
  return s;
}

describe('responsive layouts', () => {
  it('lays out a responsive frame at a breakpoint, layers following their constraints', () => {
    const s = doc();
    const L = new Layout(s, mono, tablet);
    L.page('p');
    expect(L.boxes.get('hero')!.w).toBe(768);
    expect(L.boxes.get('logo')!.x).toBe(20);                // left: stays
    expect(L.boxes.get('cta')!.x).toBe(1080 - 432);          // right: keeps its distance from the right edge
    expect(L.boxes.get('bar')!.w).toBe(768);                 // left & right: stretches
    expect(L.boxes.get('mid')!.x).toBe(550 - 216);           // centre
    expect(L.boxes.get('inst/tag')!.x).toBe(270);            // in a wider instance, the tag stays right
    // The base design is unchanged.
    const L0 = new Layout(s, mono);
    L0.page('p');
    expect(L0.boxes.get('hero')!.w).toBe(1200);
    expect(L0.boxes.get('cta')!.x).toBe(1080);
  });

  it('writes layout changes at a breakpoint to its overrides, and reads them back', () => {
    const s = doc();
    s.setBreakpoint(tablet);
    expect(s.get('hero')!.w).toBe(768);
    s.change([{ op: 'set', id: 'logo', props: { w: 60, fill: { color: '#ff0000' } } }]);
    expect(s.base('logo')!.w).toBe(100);                                   // the desktop design keeps its width
    expect((s.base('logo')!.bp as Record<string, { w: number }>).tablet.w).toBe(60);
    expect(s.base('logo')!.fill).toEqual({ color: '#ff0000' });            // colours are the same at every width
    expect(s.get('logo')!.w).toBe(60);
    // Setting it back to the desktop value removes the override.
    s.change([{ op: 'set', id: 'logo', props: { w: 100 } }]);
    expect(s.base('logo')!.bp).toBeUndefined();
    // Outside responsive frames edits are ordinary.
    s.change([{ op: 'set', id: 'tag', props: { w: 30 } }]);
    expect(s.base('tag')!.w).toBe(30);
    s.setBreakpoint(null);
    expect(s.get('hero')!.w).toBe(1200);
  });

  it('moves layers by their constraints when a plain frame is resized in the desktop design', () => {
    const s = doc();
    s.change([{ op: 'set', id: 'hero', props: { w: 1000 } }]);
    expect(s.get('cta')!.x).toBe(880);
    expect(s.get('bar')!.w).toBe(1000);
    expect(s.get('logo')!.x).toBe(20);
  });

  it('turns the difference at a breakpoint into a media query', () => {
    const css = cssDiff('.a {\n  width: 100px;\n  left: 0px;\n}\n.b {\n  color: red;\n}', '.a {\n  width: 50px;\n}\n.b {\n  color: red;\n}');
    expect(css).toBe('.a {\n  width: 50px;\n  left: unset;\n}');
    expect(mediaQuery(tablet, css)).toContain('@media (max-width: 1023px)');
    expect(mediaQuery(tablet, '')).toBe('');
  });
});
