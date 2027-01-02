// Motion on published pages: a layer can animate in (when the page loads or when it scrolls into view) and respond to hover and
// press. It's stored as data (`motion` on the layer) and published as a `data-motion` attribute of names and numbers, which a
// small runtime on the page plays with the Motion library. Nothing here is code, so a design can't run script on a site.

export type Ease = 'out' | 'in' | 'inout' | 'linear' | 'spring';
export type AppearOn = 'load' | 'view' | 'repeat';
/** How a layer differs from how it's designed: moved (px), scaled, turned (degrees), faded (0…1), blurred (px). */
export interface Pose { opacity?: number; x?: number; y?: number; scale?: number; rotate?: number; blur?: number }
export interface Appear extends Pose { on: AppearOn; duration?: number; delay?: number; ease?: Ease }
export interface Gesture extends Omit<Pose, 'blur'> { duration?: number }
export interface LayerMotion { appear?: Appear; hover?: Gesture; press?: Gesture }

const RANGES: Record<string, [number, number]> = {
  opacity: [0, 1], x: [-2000, 2000], y: [-2000, 2000], scale: [0, 4], rotate: [-720, 720], blur: [0, 100], duration: [0, 10000], delay: [0, 10000],
};
const SHORT: Record<string, string> = { opacity: 'o', x: 'x', y: 'y', scale: 's', rotate: 'r', blur: 'b', duration: 't', delay: 'd' };
const POSE_KEYS = ['opacity', 'x', 'y', 'scale', 'rotate', 'blur'] as const;

/** The grammar of `data-motion` (Keystone's DesignMarkup checks the same). */
export const MOTION_ATTR = /^(?:(?:appear=(?:load|view|repeat)|(?:[hp]\.)?[oxysrbtd]=-?\d{1,5}(?:\.\d{1,3})?|e=(?:out|in|inout|linear|spring))(?: |$))+$/;

/** The document's rule for `motion` (the server's Document.CheckMotion checks the same). */
export function checkMotion(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return 'Motion is an object.';
  for (const [part, val] of Object.entries(v as Record<string, unknown>)) {
    if (!['appear', 'hover', 'press'].includes(part)) return `Motion can't have ${part}.`;
    if (val === null || val === undefined) continue;
    if (typeof val !== 'object' || Array.isArray(val)) return `Motion's ${part} is an object.`;
    for (const [k, x] of Object.entries(val as Record<string, unknown>)) {
      if (part === 'appear' && k === 'on') { if (!['load', 'view', 'repeat'].includes(x as string)) return 'An appear effect plays on load, view or repeat.'; continue; }
      if (part === 'appear' && k === 'ease') { if (!['out', 'in', 'inout', 'linear', 'spring'].includes(x as string)) return 'An easing is out, in, inout, linear or spring.'; continue; }
      const r = RANGES[k];
      if (!r || (part !== 'appear' && (k === 'blur' || k === 'delay'))) return `Motion's ${part} can't have ${k}.`;
      if (typeof x !== 'number' || !isFinite(x) || x < r[0] || x > r[1]) return `Motion's ${k} is a number from ${r[0]} to ${r[1]}.`;
    }
    if (part === 'appear' && !(val as Record<string, unknown>).on) return 'An appear effect says when it plays.';
  }
  return null;
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);

/** The `data-motion` value for a layer, or null when it has none. */
export function motionAttr(m: LayerMotion | null | undefined): string | null {
  if (!m) return null;
  const parts: string[] = [];
  if (m.appear?.on) {
    parts.push(`appear=${m.appear.on}`);
    for (const k of [...POSE_KEYS, 'duration', 'delay'] as const) if (m.appear[k] !== undefined) parts.push(`${SHORT[k]}=${num(m.appear[k]!)}`);
    if (m.appear.ease) parts.push(`e=${m.appear.ease}`);
  }
  for (const [g, p] of [['hover', 'h'], ['press', 'p']] as const) {
    const v = m[g];
    if (!v) continue;
    for (const k of ['opacity', 'x', 'y', 'scale', 'rotate', 'duration'] as const) if (v[k] !== undefined) parts.push(`${p}.${SHORT[k]}=${num(v[k]!)}`);
  }
  const s = parts.join(' ');
  return s && MOTION_ATTR.test(s) ? s : null;
}

/** Ready-made appear effects: how the layer starts before it moves to its designed place. */
export const APPEAR_PRESETS: [string, string, Pose][] = [
  ['fade', 'Fade in', { opacity: 0 }],
  ['up', 'Slide up', { opacity: 0, y: 24 }],
  ['down', 'Slide down', { opacity: 0, y: -24 }],
  ['left', 'Slide in from right', { opacity: 0, x: 40 }],
  ['right', 'Slide in from left', { opacity: 0, x: -40 }],
  ['scale', 'Grow', { opacity: 0, scale: 0.9 }],
  ['blur', 'Blur in', { opacity: 0, blur: 8 }],
];

// ------------------------------------------------------------------ playing it on the canvas and in the presentation
/** Where a layer is in its motion right now: added to how it's designed. */
export interface PoseNow { opacity: number; x: number; y: number; scale: number; rotate: number; blur: number }
export const REST: PoseNow = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0 };

/** Easing, as the runtime uses: out/in/inout are the usual cubic curves; spring a gently bouncing settle. */
export function ease(kind: Ease | undefined, t: number): number {
  t = Math.max(0, Math.min(1, t));
  switch (kind ?? 'out') {
    case 'linear': return t;
    case 'in': return t * t * t;
    case 'inout': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'spring': return t >= 1 ? 1 : 1 - Math.exp(-6 * t) * Math.cos(9 * t);
    default: return 1 - Math.pow(1 - t, 3);
  }
}

const mix = (a: PoseNow, b: PoseNow, e: number): PoseNow => ({
  opacity: a.opacity + (b.opacity - a.opacity) * e, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e,
  scale: a.scale + (b.scale - a.scale) * e, rotate: a.rotate + (b.rotate - a.rotate) * e, blur: a.blur + (b.blur - a.blur) * e,
});
const full = (p: Pose | undefined): PoseNow => ({ ...REST, ...Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => k in REST)) });

/**
 * A layer's pose: `since` ms after its appear effect started (null: it hasn't started, so it's at its start), and its hover
 * and press targets weighted 0…1 (how far each is in).
 */
export function poseAt(m: LayerMotion, since: number | null, hover = 0, press = 0): PoseNow {
  let p = REST;
  if (m.appear?.on) {
    const start = full(m.appear);
    if (since === null) p = start;
    else {
      const t = (since - (m.appear.delay ?? 0)) / Math.max(1, m.appear.duration ?? 500);
      p = t <= 0 ? start : mix(start, REST, ease(m.appear.ease, t));
    }
  }
  const add = (g: Gesture | undefined, w: number) => {
    if (!g || w <= 0) return;
    const to = full(g);
    p = { ...p, x: p.x + to.x * w, y: p.y + to.y * w, rotate: p.rotate + to.rotate * w, scale: p.scale * (1 + (to.scale - 1) * w), opacity: p.opacity * (1 + (to.opacity - 1) * w) };
  };
  add(m.hover, hover);
  add(m.press, press);
  return p;
}

/** True once an appear effect has finished (so nothing needs drawing again for it). */
export function appearDone(m: LayerMotion, since: number) {
  if (!m.appear?.on) return true;
  const end = (m.appear.delay ?? 0) + (m.appear.duration ?? 500) * (m.appear.ease === 'spring' ? 1.6 : 1);
  return since >= end;
}

// ------------------------------------------------------------------ the runtime, for exported code
/**
 * The page runtime: reads `data-motion` and plays it with Motion. `from` is where Motion is imported from. Visitors who ask
 * their system for less motion get none. Exported code uses this; Keystone has its own copy of the same behaviour.
 */
export function motionRuntime(from: string) {
  return `// Plays the design's motion (data-motion attributes) with Motion: https://motion.dev (MIT).
import { animate, hover, inView, press, spring } from '${from}';

const KEYS = { o: 'opacity', x: 'x', y: 'y', s: 'scale', r: 'rotate', b: 'blur' };
const REST = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0 };

export function parseMotion(text) {
  const m = { appear: null, from: {}, t: 500, d: 0, e: 'out', hover: {}, press: {}, ht: 200, pt: 150 };
  for (const part of (text || '').split(' ')) {
    const [k, v] = part.split('=');
    if (k === 'appear') m.appear = v;
    else if (k === 'e') m.e = v;
    else if (k === 't') m.t = +v;
    else if (k === 'd') m.d = +v;
    else if (k === 'h.t') m.ht = +v;
    else if (k === 'p.t') m.pt = +v;
    else if (k.startsWith('h.') && KEYS[k[2]]) m.hover[KEYS[k[2]]] = +v;
    else if (k.startsWith('p.') && KEYS[k[2]]) m.press[KEYS[k[2]]] = +v;
    else if (KEYS[k]) m.from[KEYS[k]] = +v;
  }
  return m;
}

const style = (p) => {
  const s = {};
  for (const [k, v] of Object.entries(p)) if (k === 'blur') s.filter = \`blur(\${v}px)\`; else s[k] = v;
  return s;
};
const easing = (e, t) => e === 'spring' ? { type: spring, duration: t / 1000, bounce: 0.25 }
  : { duration: t / 1000, ease: e === 'in' ? 'easeIn' : e === 'inout' ? 'easeInOut' : e === 'linear' ? 'linear' : 'easeOut' };

/** Starts the motion of every element with data-motion under root; returns a function that stops it. */
export function startMotion(root = document) {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const stops = [];
  for (const el of root.querySelectorAll('[data-motion]')) {
    if (el.__motion) continue;
    el.__motion = true;
    const m = parseMotion(el.getAttribute('data-motion'));
    const rest = Object.fromEntries(Object.keys({ ...m.from, ...m.hover, ...m.press }).map((k) => [k, REST[k]]));
    if (m.appear) {
      const to = Object.fromEntries(Object.keys(m.from).map((k) => [k, REST[k]]));
      animate(el, style(m.from), { duration: 0 });
      const play = () => { animate(el, style(to), { ...easing(m.e, m.t), delay: m.d / 1000 }); };
      if (m.appear === 'load') play();
      else stops.push(inView(el, () => { play(); if (m.appear === 'repeat') return () => animate(el, style(m.from), { duration: 0 }); }, { amount: 0.2 }));
    }
    const gesture = (to, t) => animate(el, style(to), { duration: t / 1000, ease: 'easeOut' });
    if (Object.keys(m.hover).length) stops.push(hover(el, () => { gesture(m.hover, m.ht); return () => gesture(rest, m.ht); }));
    if (Object.keys(m.press).length) stops.push(press(el, () => { gesture({ ...m.hover, ...m.press }, m.pt); return () => gesture(el.matches(':hover') ? m.hover : rest, m.pt); }));
  }
  return () => stops.forEach((s) => s());
}
`;
}
