// Gradients, effects (drop and inner shadows, layer and background blur) and blend modes: the one place that turns them
// into canvas drawing and CSS, so the canvas, the present view and the exports agree.
import type { DNode, Effect, Gradient, Paint } from './model';

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

/** A layer's effects; a file from before effects keeps its one drop shadow in `shadow`. */
export function effectsOf(n: DNode): Effect[] {
  if (n.effects) return n.effects;
  return n.shadow ? [{ type: 'drop', x: n.shadow.x, y: n.shadow.y, blur: n.shadow.blur, color: n.shadow.color }] : [];
}
export const shown = (n: DNode) => effectsOf(n).filter((e) => !e.hidden);
export const shadowsOf = (n: DNode, type: 'drop' | 'inner') => shown(n).filter((e): e is Extract<Effect, { type: 'drop' | 'inner' }> => e.type === type);
export const blurOf = (n: DNode, type: 'layer-blur' | 'bg-blur') => shown(n).filter((e): e is Extract<Effect, { type: 'layer-blur' | 'bg-blur' }> => e.type === type).reduce((t, e) => t + e.radius, 0);

/** Stops sorted by position, at least two. */
export function stopsOf(g: Gradient) {
  const s = [...g.stops].sort((a, b) => a.pos - b.pos);
  return s.length >= 2 ? s : s.length === 1 ? [s[0], { ...s[0], pos: 1 }] : [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#000000' }];
}

/** A new gradient from a solid colour: that colour fading to transparent. */
export function gradientFrom(color: string, type: Gradient['type']): Gradient {
  const c = color.slice(0, 7);
  return { type, angle: 180, stops: [{ pos: 0, color: c }, { pos: 1, color: c + '00' }] };
}

// ------------------------------------------------------------------------------------------- canvas
export function canvasPaint(ctx: CanvasRenderingContext2D, p: Paint, b: { x: number; y: number; w: number; h: number }): string | CanvasGradient {
  const g = p.gradient;
  if (!g) return p.color;
  let grad: CanvasGradient;
  if (g.type === 'radial') {
    // A circle from the centre reaching the corners, as CSS's radial-gradient(circle, …).
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1e-6, Math.hypot(b.w / 2, b.h / 2)));
  } else {
    const [x0, y0, x1, y1] = linearLine(g.angle ?? 180, b);
    grad = ctx.createLinearGradient(x0, y0, x1, y1);
  }
  for (const s of stopsOf(g)) grad.addColorStop(Math.max(0, Math.min(1, s.pos)), s.color);
  return grad;
}

/** The gradient line CSS uses for linear-gradient(<angle>deg): through the centre, long enough to reach the corners. */
export function linearLine(angle: number, b: { x: number; y: number; w: number; h: number }): [number, number, number, number] {
  const a = (angle * Math.PI) / 180;
  const dx = Math.sin(a), dy = -Math.cos(a);
  const half = (Math.abs(b.w * dx) + Math.abs(b.h * dy)) / 2;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return [cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half];
}

// ------------------------------------------------------------------------------------------- CSS
const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const pct = (n: number) => `${Math.round(n * 10000) / 100}%`;

export function gradientCss(g: Gradient, opacity = 1): string {
  const stops = stopsOf(g).map((s) => `${withOpacity(s.color, opacity)} ${pct(s.pos)}`).join(', ');
  return g.type === 'radial' ? `radial-gradient(circle, ${stops})` : `linear-gradient(${Math.round((g.angle ?? 180) * 100) / 100}deg, ${stops})`;
}

export function withOpacity(color: string, opacity = 1) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!m || (opacity >= 1 && !m[2])) return color;
  const n = parseInt(m[1], 16);
  const a = (m[2] ? parseInt(m[2], 16) / 255 : 1) * opacity;
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * 1000) / 1000})`;
}

/** box-shadow (or text-shadow for text, which has no inner shadows or spread), filter, backdrop-filter and blend. */
export function effectsCss(n: DNode, isText: boolean): Record<string, string> {
  const css: Record<string, string> = {};
  const drops = shadowsOf(n, 'drop'), inners = isText ? [] : shadowsOf(n, 'inner');
  const one = (e: { x: number; y: number; blur: number; spread?: number; color: string }, inset: boolean) =>
    `${inset ? 'inset ' : ''}${px(e.x)} ${px(e.y)} ${px(e.blur)}${!isText && e.spread ? ' ' + px(e.spread) : ''} ${withOpacity(e.color)}`;
  const list = [...inners.map((e) => one(e, true)), ...drops.map((e) => one(e, false))];
  if (list.length) css[isText ? 'text-shadow' : 'box-shadow'] = list.join(', ');
  const blur = blurOf(n, 'layer-blur');
  if (blur > 0) css.filter = `blur(${px(blur)})`;
  const bg = blurOf(n, 'bg-blur');
  if (bg > 0) { css['backdrop-filter'] = `blur(${px(bg)})`; css['-webkit-backdrop-filter'] = css['backdrop-filter']; }
  if (n.blend && n.blend !== 'normal') css['mix-blend-mode'] = n.blend;
  return css;
}
