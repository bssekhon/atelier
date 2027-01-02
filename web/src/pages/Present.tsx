import { useEffect, useRef, useState } from 'react';
import { Box, Layout } from '../doc/layout';
import { canvasMeasurer, drawBoxes, ImageCache } from '../doc/render';
import { fontsRevision, loadBrandFonts, onFontsChanged } from '../doc/fonts';
import { breakpointsOf } from '../doc/responsive';
import { smartFrame } from '../doc/smart';
import { appearDone, ease as easeOf, poseAt, scrollProgress, staggerDelay, type LayerMotion } from '../doc/motion';
import { DocStore } from '../doc/store';
import { Sync } from '../doc/sync';
import { PROTOTYPE_URL, type Interaction, type Transition } from '../doc/model';
import { navigate } from '../router';

interface Overlay { frame: string; how: Interaction; t0: number; closing: number | null }
interface Place { s: number; x: number; y: number }

/** Going back plays the way in backwards. */
const BACK: Record<Transition, Transition> = { instant: 'instant', dissolve: 'dissolve', smart: 'smart', 'slide-left': 'slide-right', 'slide-right': 'slide-left', 'slide-up': 'slide-down', 'slide-down': 'slide-up' };
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * The prototype: one frame at a time, filling the window. Clicking linked layers goes to another frame (with an animation,
 * smart animate included), opens a frame over this one (an overlay), goes back, closes the overlay or opens a web address.
 * Edits show live.
 */
export function Present({ fileId }: { fileId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const params = new URLSearchParams(location.search);
  const [store] = useState(() => new DocStore());
  const [ready, setReady] = useState(false);
  const state = useRef<{ frame: string | null; history: { frame: string; how: Interaction | null }[]; anim: { from: string; t0: number; how: Interaction } | null; overlays: Overlay[]; hover: boolean; scroll: number; shown: Map<string, number>; seen: Map<string, number>; gestures: Map<string, { kind: 'hover' | 'press'; on: boolean; t: number; ease: 'out' | 'spring' }> }>({ frame: null, history: [], anim: null, overlays: [], hover: false, scroll: 0, shown: new Map(), seen: new Map(), gestures: new Map() });
  const [, force] = useState(0);

  useEffect(() => {
    const sync = new Sync(fileId, store, params.get('n') ? `version=approved&n=${encodeURIComponent(params.get('n')!)}` : params.get('version') === 'approved' ? 'version=approved' : undefined);
    store.send = () => {};   // presenting never changes the file
    let raf = 0;
    const images = new ImageCache(() => draw());
    const offFonts = onFontsChanged(() => draw());
    void loadBrandFonts();
    const pageId = () => params.get('page') && store.get(params.get('page')!) ? params.get('page')! : store.pages()[0]?.id;
    const frames = () => store.children(pageId() ?? '').filter((n) => n.type === 'frame' || n.type === 'component').sort((a, b) => Number(a.type === 'component') - Number(b.type === 'component'));
    const startFrame = () => {
      const want = params.get('frame');
      if (want && frames().some((f) => f.id === want)) return want;
      const page = store.get(pageId());
      return page?.startFrame && frames().some((f) => f.id === page.startFrame) ? page.startFrame : frames()[0]?.id ?? null;
    };
    let layout: { L: Layout; rev: string } | null = null;
    const boxOf = (id: string) => {
      // The breakpoint for this window's width, as a browser would apply the media queries.
      const bp = [...breakpointsOf(store.get('root'))].sort((a, b) => a.maxWidth - b.maxWidth).find((b) => window.innerWidth <= b.maxWidth) ?? null;
      const rev = `${store.revision}|${fontsRevision}|${bp?.id ?? ''}`;
      if (!layout || layout.rev !== rev) { const L = new Layout(store, canvasMeasurer, bp); L.page(pageId() ?? ''); layout = { L, rev }; }
      // A frame linked from another page is laid out on its own.
      return layout.L.boxes.get(id) ?? layout.L.layer(id);
    };
    const size = () => ({ w: ref.current!.clientWidth, h: ref.current!.clientHeight });
    const fit = (b: Box): Place => {
      const { w, h } = size();
      // Fit the width; a frame taller than the window scrolls (pages of a website usually are).
      const s = Math.min(1, (w - 40) / b.w);
      const tall = b.h * s > h - 40;
      const maxScroll = Math.max(0, b.h * s - h + 40);
      state.current.scroll = Math.min(maxScroll, Math.max(0, state.current.scroll));
      return { s, x: (w - b.w * s) / 2, y: tall ? 20 - state.current.scroll : (h - b.h * s) / 2 };
    };
    /** Where an overlay sits: at the base frame's scale, in the part of the frame that's in the window. */
    const overlayPlace = (o: Overlay, ob: Box): Place | null => {
      const base = state.current.frame ? boxOf(state.current.frame) : null;
      if (!base) return null;
      const f = fit(base);
      const { h } = size();
      const top = Math.max(20, f.y), bottom = Math.min(h - 20, f.y + base.h * f.s);
      const W = ob.w * f.s, H = ob.h * f.s, left = f.x, right = f.x + base.w * f.s;
      const cx = left + (right - left - W) / 2, cy = top + (bottom - top - H) / 2;
      const pos = o.how.position ?? 'center';
      return { s: f.s, x: pos === 'left' ? left : pos === 'right' ? right - W : cx, y: pos === 'top' ? top : pos === 'bottom' ? bottom - H : cy };
    };
    // Motion: appear effects start when their frame is shown (or, for scrolled ones, when they come into view); hover and
    // press follow the pointer. `moreMotion` asks for another frame while anything is still moving.
    let moreMotion = false;
    const gestureWeight = (id: string, kind: 'hover' | 'press', dur: number) => {
      const g = state.current.gestures.get(`${kind}:${id}`);
      if (!g) return 0;
      const t = Math.min(1, (performance.now() - g.t) / Math.max(1, dur * (g.ease === 'spring' ? 1.6 : 1)));
      if (t < 1) moreMotion = true;
      return g.on ? easeOf(g.ease, t) : 1 - easeOf('out', t);
    };
    const poseFor = (frame: Box, place: Place) => (b: Box) => {
      const m = b.node.motion as LayerMotion | undefined;
      if (!m) return null;
      const st = state.current;
      const now = performance.now();
      const extra = b.parent ? staggerDelay(b.parent.node.motion as LayerMotion | undefined, b.parent.children, b) : 0;
      let since: number | null = null;
      if (m.appear?.on) {
        const start = m.appear.on === 'load' ? st.shown.get(frame.id) ?? (st.shown.set(frame.id, now), now) : st.seen.get(b.id);
        since = start === undefined ? null : now - start;
        if (since === null || !appearDone(m, since, extra)) moreMotion = true;
      }
      // Scroll effects follow where the layer is in the window (as designed, before its own motion).
      const scroll = m.scroll ? scrollProgress(place.y + (b.y - frame.y) * place.s, b.h * place.s, size().h) : null;
      return poseAt(m, since, m.hover ? gestureWeight(b.id, 'hover', m.hover.duration ?? 200) : 0, m.press ? gestureWeight(b.id, 'press', m.press.duration ?? 120) : 0, scroll, extra);
    };
    /** Marks the layers with a scrolled appear effect that are now in the window (and, for "each time", those that left). */
    const watchView = (frame: Box, p: Place) => {
      const st = state.current;
      const { h } = size();
      const now = performance.now();
      const walk = (b: Box) => {
        const on = (b.node.motion as LayerMotion | undefined)?.appear?.on;
        if (on === 'view' || on === 'repeat') {
          const top = p.y + (b.y - frame.y) * p.s, bottom = top + b.h * p.s;
          const visible = bottom > 0 && top < h - Math.min(b.h * p.s, h) * 0.2;
          if (visible && !st.seen.has(b.id)) st.seen.set(b.id, now);
          if (!visible && on === 'repeat' && st.seen.has(b.id) && (bottom < 0 || top > h)) st.seen.delete(b.id);
        }
        b.children.forEach(walk);
      };
      walk(frame);
    };
    const paintAt = (ctx: CanvasRenderingContext2D, b: Box, p: Place, alpha: number, dx = 0, dy = 0, shown: Box = b) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x + dx, p.y + dy);
      ctx.scale(p.s, p.s);
      ctx.translate(-b.x, -b.y);
      ctx.save();
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      if (shown === b) watchView(b, p);
      drawBoxes(ctx, [shown], { images, pose: shown === b ? poseFor(b, p) : undefined });
      ctx.restore();
      ctx.restore();
    };
    const paint = (ctx: CanvasRenderingContext2D, b: Box, dx: number, alpha: number, dy = 0) => paintAt(ctx, b, fit(b), alpha, dx, dy);
    function draw() {
      raf = 0;
      const c = ref.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== c.clientWidth * dpr || c.height !== c.clientHeight * dpr) { c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr; }
      const ctx = c.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, c.clientWidth, c.clientHeight);
      const st = state.current;
      const cur = st.frame ? boxOf(st.frame) : null;
      if (!cur) return;
      const now = performance.now();
      let moving = false;
      moreMotion = false;
      const W = c.clientWidth, H = c.clientHeight;
      const a = st.anim;
      if (a) {
        const t = Math.min(1, (now - a.t0) / Math.max(1, a.how.duration ?? 300));
        const e = ease(t);
        const from = boxOf(a.from);
        if (from) {
          if (a.how.transition === 'dissolve') { paint(ctx, from, 0, 1); paint(ctx, cur, 0, e); }
          else if (a.how.transition === 'smart') paintAt(ctx, cur, fit(cur), 1, 0, 0, smartFrame(from, cur, e));
          else if (a.how.transition === 'slide-left') { paint(ctx, from, -W * e, 1); paint(ctx, cur, W * (1 - e), 1); }
          else if (a.how.transition === 'slide-right') { paint(ctx, from, W * e, 1); paint(ctx, cur, -W * (1 - e), 1); }
          else if (a.how.transition === 'slide-up') { paint(ctx, from, 0, 1, -H * e); paint(ctx, cur, 0, 1, H * (1 - e)); }
          else if (a.how.transition === 'slide-down') { paint(ctx, from, 0, 1, H * e); paint(ctx, cur, 0, 1, -H * (1 - e)); }
          else paint(ctx, cur, 0, 1);
        } else paint(ctx, cur, 0, 1);
        if (t < 1) moving = true; else st.anim = null;
      }
      if (!st.anim && !moving) paint(ctx, cur, 0, 1);
      // Overlays, bottom to top: the backdrop, then the frame sliding or fading in (or out, when closing).
      st.overlays = st.overlays.filter((o) => !(o.closing !== null && now - o.closing >= Math.max(1, o.how.duration ?? 300)) && !!boxOf(o.frame));
      for (const o of st.overlays) {
        const ob = boxOf(o.frame)!;
        const p = overlayPlace(o, ob);
        if (!p) continue;
        const dur = Math.max(1, o.how.duration ?? 300);
        const tr = o.how.transition;
        const t = tr === 'instant' ? 1 : o.closing !== null ? 1 - Math.min(1, (now - o.closing) / dur) : Math.min(1, (now - o.t0) / dur);
        if ((o.closing !== null && t > 0) || (o.closing === null && t < 1)) moving = true;
        const e = ease(t);
        if (o.how.backdrop) { ctx.save(); ctx.globalAlpha = e; ctx.fillStyle = o.how.backdrop; ctx.fillRect(0, 0, W, H); ctx.restore(); }
        const off = 1 - e;
        const dx = tr === 'slide-left' ? W * off : tr === 'slide-right' ? -W * off : 0;
        const dy = tr === 'slide-up' ? H * off : tr === 'slide-down' ? -H * off : 0;
        paintAt(ctx, ob, p, tr === 'dissolve' || tr === 'smart' ? e : 1, dx, dy);
      }
      if (moving || moreMotion) raf = requestAnimationFrame(draw);
    }
    const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const go = (to: string, how: Interaction | null, push = true) => {
      const st = state.current;
      if (st.frame && push) st.history.push({ frame: st.frame, how });
      const from = st.frame;
      st.frame = to;
      st.scroll = 0;
      st.overlays = [];
      st.anim = how && how.transition !== 'instant' && from ? { from, t0: performance.now(), how } : null;
      // The new frame's appear effects start once the transition has brought it in.
      st.shown.set(to, performance.now() + (st.anim ? Math.max(1, how!.duration ?? 300) : 0));
      st.seen.clear();
      st.gestures.clear();
      const url = new URL(location.href);
      url.searchParams.set('frame', to);
      history.replaceState(null, '', url);
      force((n) => n + 1);
      redraw();
    };
    const closeTop = () => {
      const o = [...state.current.overlays].reverse().find((x) => x.closing === null);
      if (!o) return false;
      o.closing = performance.now();
      redraw();
      return true;
    };
    const back = () => {
      if (closeTop()) return;
      const st = state.current;
      const prev = st.history.pop();
      if (prev) go(prev.frame, { to: '', transition: prev.how ? BACK[prev.how.transition] ?? 'slide-right' : 'slide-right', duration: prev.how?.duration ?? 250 }, false);
    };
    const act = (l: Interaction) => {
      const action = l.action ?? 'navigate';
      if (action === 'back') return back();
      if (action === 'close') { closeTop(); return; }
      if (action === 'url') { if (l.url && PROTOTYPE_URL.test(l.url)) window.open(l.url, '_blank', 'noopener,noreferrer'); return; }
      if (!l.to || !store.get(l.to)) return;
      if (action === 'overlay') {
        state.current.overlays.push({ frame: l.to, how: l, t0: performance.now(), closing: null });
        state.current.shown.set(l.to, performance.now() + (l.transition === 'instant' ? 0 : Math.max(1, l.duration ?? 300)));
        redraw();
        return;
      }
      go(l.to, l);
    };
    /** Where a click lands: the top overlay (or outside it), else the frame. */
    const hitAt = (clientX: number, clientY: number): { link: Interaction | null; outside: Overlay | null; box?: Box | null } => {
      const st = state.current;
      const r = ref.current!.getBoundingClientRect();
      const px = clientX - r.left, py = clientY - r.top;
      const top = [...st.overlays].reverse().find((o) => o.closing === null);
      let box: Box | null = null, p: Place | null = null;
      if (top) {
        box = boxOf(top.frame) ?? null;
        p = box ? overlayPlace(top, box) : null;
        if (!box || !p) return { link: null, outside: null };
        if (px < p.x || py < p.y || px > p.x + box.w * p.s || py > p.y + box.h * p.s) return { link: null, outside: top };
      } else {
        box = st.frame ? boxOf(st.frame) ?? null : null;
        if (!box) return { link: null, outside: null };
        p = fit(box);
      }
      const x = (px - p.x) / p.s + box.x, y = (py - p.y) / p.s + box.y;
      let found = null as Box | null;
      const hit = (b: Box) => {
        if (b.node.visible === false || b.node.mask === true || x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) return;
        found = b;
        b.children.forEach(hit);
      };
      hit(box);
      for (let b: Box | null = found; b; b = b.parent) {
        const l = b.node.onClick;
        if (l && (l.action === 'back' || l.action === 'close' || (l.action === 'url' && l.url) || (l.to && store.get(l.to)))) return { link: l, outside: null, box: found };
      }
      return { link: null, outside: null, box: found };
    };
    const c = ref.current!;
    const click = (e: MouseEvent) => {
      const h = hitAt(e.clientX, e.clientY);
      if (h.outside) { if (h.outside.how.closeOutside !== false) closeTop(); return; }
      if (h.link) act(h.link);
    };
    /** Hover and press: the layer under the pointer and the layers it's in, where they have that effect. */
    const gesture = (kind: 'hover' | 'press', under: Box | null | undefined) => {
      const st = state.current;
      const want = new Set<string>();
      for (let b = under ?? null; b; b = b.parent) if ((b.node.motion as LayerMotion | undefined)?.[kind]) want.add(b.id);
      const now = performance.now();
      let changed = false;
      for (const [k, g] of st.gestures) if (k.startsWith(kind + ':') && g.on && !want.has(k.slice(kind.length + 1))) { g.on = false; g.t = now; changed = true; }
      for (const id of want) {
        const g = st.gestures.get(`${kind}:${id}`);
        const e = (store.get(id.split('/').pop()!)?.motion as LayerMotion | undefined)?.[kind]?.ease === 'spring' ? 'spring' : 'out';
        if (!g || !g.on) { st.gestures.set(`${kind}:${id}`, { kind, on: true, t: now, ease: e }); changed = true; }
      }
      if (changed) redraw();
    };
    const mm = (e: MouseEvent) => {
      const h = hitAt(e.clientX, e.clientY);
      gesture('hover', h.box);
      const on = !!h.link;
      if (on !== state.current.hover) { state.current.hover = on; c.style.cursor = on ? 'pointer' : 'default'; }
    };
    const md = (e: MouseEvent) => gesture('press', hitAt(e.clientX, e.clientY).box);
    const mu = () => gesture('press', null);
    const key = (e: KeyboardEvent) => {
      const st = state.current;
      if (e.key === 'Backspace' || e.key === 'ArrowLeft') back();
      if (e.key === 'r' || e.key === 'R') { const s = startFrame(); if (s) { st.history = []; go(s, null, false); } }
      if (e.key === 'Escape' && !closeTop()) navigate(`/files/${fileId}?node=${st.frame ?? ''}`);
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); state.current.scroll += e.deltaY; redraw(); };
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('click', click);
    c.addEventListener('mousemove', mm);
    c.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', redraw);
    store.subscribe(() => {
      if (!state.current.frame || !store.get(state.current.frame)) state.current.frame = startFrame();
      setReady(true);
      redraw();
    });
    sync.onInit = () => {
      if (!state.current.frame) state.current.frame = startFrame();
      if (state.current.frame && !state.current.shown.has(state.current.frame)) state.current.shown.set(state.current.frame, performance.now() + 150);
      setReady(true);
      redraw();
    };
    return () => { offFonts(); sync.close(); c.removeEventListener('click', click); c.removeEventListener('wheel', wheel); c.removeEventListener('mousemove', mm); c.removeEventListener('mousedown', md); window.removeEventListener('mouseup', mu); window.removeEventListener('keydown', key); window.removeEventListener('resize', redraw); cancelAnimationFrame(raf); };
  }, [fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = state.current.frame ? store.get(state.current.frame) : null;
  return (
    <div className="present">
      <canvas ref={ref} className="present-canvas" aria-label={cur?.name ? `Prototype: ${cur.name}` : 'Prototype'} />
      <div className="present-bar">
        <span>{cur?.name ?? (ready ? 'This page has no frames to present.' : 'Loading…')}</span>
        <span className="muted small">Click links · ← back · R restart · Esc close or edit</span>
        <button onClick={() => navigate(`/files/${fileId}?node=${state.current.frame ?? ''}`)}>Edit</button>
      </div>
    </div>
  );
}
