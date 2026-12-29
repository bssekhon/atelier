import { describe, expect, it } from 'vitest';
import { effectsCss, effectsOf, gradientCss, linearLine } from './effects';
import type { DNode } from './model';

describe('effects', () => {
  it('reads an old single shadow as a drop shadow', () => {
    const n: DNode = { id: 'a', type: 'rect', shadow: { x: 0, y: 4, blur: 12, color: '#00000040' } };
    expect(effectsOf(n)).toEqual([{ type: 'drop', x: 0, y: 4, blur: 12, color: '#00000040' }]);
    expect(effectsCss(n, false)['box-shadow']).toBe('0px 4px 12px rgba(0, 0, 0, 0.251)');
  });

  it('writes shadows, blurs and blend modes as CSS', () => {
    const n: DNode = { id: 'a', type: 'rect', blend: 'multiply', effects: [
      { type: 'drop', x: 0, y: 2, blur: 8, spread: 1, color: '#000000' },
      { type: 'inner', x: 1, y: 1, blur: 2, color: '#ffffff80' },
      { type: 'layer-blur', radius: 3, hidden: true },
      { type: 'bg-blur', radius: 10 },
    ] };
    const css = effectsCss(n, false);
    expect(css['box-shadow']).toBe('inset 1px 1px 2px rgba(255, 255, 255, 0.502), 0px 2px 8px 1px #000000');
    expect(css.filter).toBeUndefined();
    expect(css['backdrop-filter']).toBe('blur(10px)');
    expect(css['mix-blend-mode']).toBe('multiply');
    // Text has no inner shadows or spread.
    expect(effectsCss({ ...n, type: 'text' }, true)['text-shadow']).toBe('0px 2px 8px #000000');
  });

  it('writes gradients as CSS and finds the line CSS uses', () => {
    expect(gradientCss({ type: 'linear', angle: 90, stops: [{ pos: 1, color: '#0000ff' }, { pos: 0, color: '#ff0000' }] })).toBe('linear-gradient(90deg, #ff0000 0%, #0000ff 100%)');
    expect(gradientCss({ type: 'radial', stops: [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#ffffff00' }] }, 0.5)).toBe('radial-gradient(circle, rgba(255, 255, 255, 0.5) 0%, rgba(255, 255, 255, 0) 100%)');
    expect(linearLine(180, { x: 0, y: 0, w: 100, h: 50 }).map((v) => Math.round(v) + 0)).toEqual([50, 0, 50, 50]);
    expect(linearLine(90, { x: 0, y: 0, w: 100, h: 50 }).map((v) => Math.round(v) + 0)).toEqual([0, 25, 100, 25]);
  });
});
