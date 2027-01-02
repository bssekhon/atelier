// Motion on published pages: a layer can animate in (when the page loads or when it scrolls into view) and respond to hover and
// press. It's stored as data (`motion` on the layer) and published as a `data-motion` attribute of names and numbers, which a
// small runtime on the page plays with the Motion library. Nothing here is code, so a design can't run script on a site.

export type Ease = 'out' | 'in' | 'inout' | 'linear' | 'spring';
export type AppearOn = 'load' | 'view' | 'repeat';
/** How a layer differs from how it's designed: moved (px), scaled, turned (degrees), faded (0…1), blurred (px). */
export interface Pose { opacity?: number; x?: number; y?: number; scale?: number; rotate?: number; blur?: number }
export interface Appear extends Pose { on: AppearOn; duration?: number; delay?: number; ease?: Ease }
export interface Gesture extends Omit<Pose, 'blur'> { duration?: number; ease?: 'out' | 'spring' }
/** Linked to scrolling: `from` as the layer comes in at the bottom of the window, `to` as it leaves at the top. */
export interface ScrollEffect { from: Pose; to: Pose }
/**
 * appear, hover and press; scroll (parallax, zoom, fade or turn as the page scrolls); stagger (ms): on a frame, the layers
 * in it with an appear effect start one after another, this far apart (items of a CMS list too).
 */
export interface LayerMotion { appear?: Appear; hover?: Gesture; press?: Gesture; scroll?: ScrollEffect; stagger?: number }

const RANGES: Record<string, [number, number]> = {
  opacity: [0, 1], x: [-2000, 2000], y: [-2000, 2000], scale: [0, 4], rotate: [-720, 720], blur: [0, 100], duration: [0, 10000], delay: [0, 10000],
};
const SHORT: Record<string, string> = { opacity: 'o', x: 'x', y: 'y', scale: 's', rotate: 'r', blur: 'b', duration: 't', delay: 'd' };
const POSE_KEYS = ['opacity', 'x', 'y', 'scale', 'rotate', 'blur'] as const;

/** The grammar of `data-motion` (Keystone's DesignMarkup checks the same). */
export const MOTION_ATTR = /^(?:(?:appear=(?:load|view|repeat)|(?:(?:[hp]|s[01])\.)?[oxysrbtdg]=-?\d{1,5}(?:\.\d{1,3})?|(?:[hp]\.)?e=(?:out|in|inout|linear|spring))(?: |$))+$/;

/** The document's rule for `motion` (the server's Document.CheckMotion checks the same). */
export function checkMotion(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return 'Motion is an object.';
  const pose = (o: unknown, what: string): string | null => {
    if (o === undefined || o === null) return null;
    if (typeof o !== 'object' || Array.isArray(o)) return `${what} is an object.`;
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      const r = RANGES[k];
      if (!r || k === 'duration' || k === 'delay') return `${what} can't have ${k}.`;
      if (typeof x !== 'number' || !isFinite(x) || x < r[0] || x > r[1]) return `Motion's ${k} is a number from ${r[0]} to ${r[1]}.`;
    }
    return null;
  };
  for (const [part, val] of Object.entries(v as Record<string, unknown>)) {
    if (!['appear', 'hover', 'press', 'scroll', 'stagger'].includes(part)) return `Motion can't have ${part}.`;
    if (val === null || val === undefined) continue;
    if (part === 'stagger') { if (typeof val !== 'number' || !isFinite(val) || val < 0 || val > 2000) return 'A stagger is 0 to 2000 ms.'; continue; }
    if (typeof val !== 'object' || Array.isArray(val)) return `Motion's ${part} is an object.`;
    if (part === 'scroll') {
      for (const k of Object.keys(val as object)) if (k !== 'from' && k !== 'to') return `A scroll effect can't have ${k}.`;
      const e = pose((val as ScrollEffect).from, 'A scroll effect\'s start') ?? pose((val as ScrollEffect).to, 'A scroll effect\'s end');
      if (e) return e;
      continue;
    }
    for (const [k, x] of Object.entries(val as Record<string, unknown>)) {
      if (part === 'appear' && k === 'on') { if (!['load', 'view', 'repeat'].includes(x as string)) return 'An appear effect plays on load, view or repeat.'; continue; }
      if (k === 'ease') {
        const ok = part === 'appear' ? ['out', 'in', 'inout', 'linear', 'spring'] : ['out', 'spring'];
        if (!ok.includes(x as string)) return `An easing here is ${ok.join(', ')}.`;
        continue;
      }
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
    if (v.ease === 'spring') parts.push(`${p}.e=spring`);
  }
  if (m.scroll) for (const [end, p] of [['from', 's0'], ['to', 's1']] as const)
    for (const k of POSE_KEYS) if (m.scroll[end]?.[k] !== undefined) parts.push(`${p}.${SHORT[k]}=${num(m.scroll[end][k]!)}`);
  if (m.stagger) parts.push(`g=${num(m.stagger)}`);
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

/** Ready-made scroll effects. */
export const SCROLL_PRESETS: [string, string, ScrollEffect][] = [
  ['parallax', 'Parallax (slower)', { from: { y: 80 }, to: { y: -80 } }],
  ['parallax-fast', 'Parallax (faster)', { from: { y: -80 }, to: { y: 80 } }],
  ['zoom', 'Zoom in', { from: { scale: 0.8 }, to: { scale: 1.1 } }],
  ['fade', 'Fade through', { from: { opacity: 0 }, to: { opacity: 1 } }],
  ['turn', 'Turn', { from: { rotate: -10 }, to: { rotate: 10 } }],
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
export function poseAt(m: LayerMotion, since: number | null, hover = 0, press = 0, scroll: number | null = null, extraDelay = 0): PoseNow {
  let p = REST;
  if (m.appear?.on) {
    const start = full(m.appear);
    if (since === null) p = start;
    else {
      const t = (since - (m.appear.delay ?? 0) - extraDelay) / Math.max(1, m.appear.duration ?? 500);
      p = t <= 0 ? start : mix(start, REST, ease(m.appear.ease, t));
    }
  }
  if (m.scroll && scroll !== null) {
    // The scroll effect's pose, on top of the appear effect's.
    const s = mix(full(m.scroll.from), full(m.scroll.to), Math.max(0, Math.min(1, scroll)));
    p = { opacity: p.opacity * s.opacity, x: p.x + s.x, y: p.y + s.y, scale: p.scale * s.scale, rotate: p.rotate + s.rotate, blur: p.blur + s.blur };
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

/** How far through the window a layer is, 0 (its top at the bottom edge) to 1 (its bottom at the top edge). */
export function scrollProgress(top: number, height: number, windowHeight: number) {
  return Math.max(0, Math.min(1, (windowHeight - top) / Math.max(1, windowHeight + height)));
}

/** A layer's extra delay from its parent's stagger: its place among the siblings with an appear effect. */
export function staggerDelay(parentMotion: LayerMotion | undefined, siblings: readonly { node: { motion?: unknown } }[], me: { node: { motion?: unknown } }) {
  const g = parentMotion?.stagger;
  if (!g) return 0;
  const i = siblings.filter((s) => (s.node.motion as LayerMotion | undefined)?.appear?.on).indexOf(me);
  return i > 0 ? i * g : 0;
}

/** True once an appear effect has finished (so nothing needs drawing again for it). */
export function appearDone(m: LayerMotion, since: number, extraDelay = 0) {
  if (!m.appear?.on) return true;
  const end = (m.appear.delay ?? 0) + extraDelay + (m.appear.duration ?? 500) * (m.appear.ease === 'spring' ? 1.6 : 1);
  return since >= end;
}

// ------------------------------------------------------------------ the runtime, for exported code
/**
 * The page runtime: reads `data-motion` and plays it with Motion. `from` is where Motion is imported from. Visitors who ask
 * their system for less motion get none. Exported code uses this; Keystone has its own copy of the same behaviour.
 */
export function motionRuntime(from: string) {
  return `// Plays the design's motion (data-motion attributes) with Motion: https://motion.dev (MIT).
import { animate, hover, inView, press, scroll, spring } from '${from}';

const KEYS = { o: 'opacity', x: 'x', y: 'y', s: 'scale', r: 'rotate', b: 'blur' };
const REST = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0 };

export function parseMotion(text) {
  const m = { appear: null, from: {}, t: 500, d: 0, e: 'out', g: 0, hover: {}, press: {}, ht: 200, pt: 150, he: 'out', pe: 'out', s0: {}, s1: {} };
  for (const part of (text || '').split(' ')) {
    const [k, v] = part.split('=');
    const [pre, key] = k.includes('.') ? k.split('.') : ['', k];
    const target = pre === 'h' ? m.hover : pre === 'p' ? m.press : pre === 's0' ? m.s0 : pre === 's1' ? m.s1 : m.from;
    if (k === 'appear') m.appear = v;
    else if (key === 'e') { if (pre === 'h') m.he = v; else if (pre === 'p') m.pe = v; else m.e = v; }
    else if (key === 't') { if (pre === 'h') m.ht = +v; else if (pre === 'p') m.pt = +v; else if (!pre) m.t = +v; }
    else if (k === 'd') m.d = +v;
    else if (k === 'g') m.g = +v;
    else if (KEYS[key]) target[KEYS[key]] = +v;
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
const rest = (p) => Object.fromEntries(Object.keys(p).map((k) => [k, REST[k]]));
/** The delay a parent's stagger adds: the element's place among its siblings that appear. */
const staggered = (el) => {
  const parent = el.parentElement?.closest('[data-motion*="g="]');
  if (!parent || el.parentElement !== parent) return 0;
  const g = parseMotion(parent.getAttribute('data-motion')).g;
  const i = [...parent.children].filter((c) => (c.getAttribute('data-motion') || '').includes('appear=')).indexOf(el);
  return i > 0 ? i * g : 0;
};

/** Starts the motion of every element with data-motion under root; returns a function that stops it. */
export function startMotion(root = document) {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const stops = [];
  for (const el of root.querySelectorAll('[data-motion]')) {
    if (el.__motion) continue;
    el.__motion = true;
    const m = parseMotion(el.getAttribute('data-motion'));
    const back = rest({ ...m.from, ...m.hover, ...m.press });
    if (Object.keys(m.s0).length || Object.keys(m.s1).length) {
      // Linked to scrolling: from the start pose as it comes in at the bottom to the end pose as it leaves at the top.
      const keys = [...new Set([...Object.keys(m.s0), ...Object.keys(m.s1)])];
      const kf = {};
      for (const k of keys) {
        const a = m.s0[k] ?? REST[k], b = m.s1[k] ?? REST[k];
        if (k === 'blur') kf.filter = [\`blur(\${a}px)\`, \`blur(\${b}px)\`]; else kf[k] = [a, b];
      }
      stops.push(scroll(animate(el, kf, { ease: 'linear' }), { target: el, offset: ['start end', 'end start'] }));
    }
    if (m.appear) {
      animate(el, style(m.from), { duration: 0 });
      const delay = (m.d + staggered(el)) / 1000;
      const play = () => { animate(el, style(rest(m.from)), { ...easing(m.e, m.t), delay }); };
      if (m.appear === 'load') play();
      else stops.push(inView(el, () => { play(); if (m.appear === 'repeat') return () => animate(el, style(m.from), { duration: 0 }); }, { amount: 0.2 }));
    }
    const gesture = (to, t, e) => animate(el, style(to), easing(e, t));
    if (Object.keys(m.hover).length) stops.push(hover(el, () => { gesture(m.hover, m.ht, m.he); return () => gesture(back, m.ht, m.he); }));
    if (Object.keys(m.press).length) stops.push(press(el, () => { gesture({ ...m.hover, ...m.press }, m.pt, m.pe); return () => gesture(el.matches(':hover') ? m.hover : back, m.pt, m.pe); }));
  }
  return () => stops.forEach((s) => s());
}
`;
}
