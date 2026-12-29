import { useEffect, useRef, useState } from 'react';
import { Box, Layout } from '../doc/layout';
import { canvasMeasurer, drawBoxes, ImageCache } from '../doc/render';
import { fontsRevision, loadBrandFonts, onFontsChanged } from '../doc/fonts';
import { breakpointsOf } from '../doc/responsive';
import { DocStore } from '../doc/store';
import { Sync } from '../doc/sync';
import type { Interaction } from '../doc/model';
import { navigate } from '../router';

/** The prototype: one frame at a time, filling the window; clicking linked layers moves between frames. Edits show live. */
export function Present({ fileId }: { fileId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const params = new URLSearchParams(location.search);
  const [store] = useState(() => new DocStore());
  const [ready, setReady] = useState(false);
  const state = useRef<{ frame: string | null; history: string[]; anim: { from: string; t0: number; how: Interaction } | null; hover: boolean; scroll: number }>({ frame: null, history: [], anim: null, hover: false, scroll: 0 });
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
    const fit = (b: Box) => {
      const c = ref.current!;
      const w = c.clientWidth, h = c.clientHeight;
      // Fit the width; a frame taller than the window scrolls (pages of a website usually are).
      const s = Math.min(1, (w - 40) / b.w);
      const tall = b.h * s > h - 40;
      const maxScroll = Math.max(0, b.h * s - h + 40);
      state.current.scroll = Math.min(maxScroll, Math.max(0, state.current.scroll));
      return { s, x: (w - b.w * s) / 2, y: tall ? 20 - state.current.scroll : (h - b.h * s) / 2 };
    };
    const paint = (ctx: CanvasRenderingContext2D, b: Box, dx: number, alpha: number, dy = 0) => {
      const f = fit(b);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(f.x + dx, f.y + dy);
      ctx.scale(f.s, f.s);
      ctx.translate(-b.x, -b.y);
      ctx.save();
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      drawBoxes(ctx, [b], { images });
      ctx.restore();
      ctx.restore();
    };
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
      const a = st.anim;
      if (a) {
        const dur = Math.max(1, a.how.duration ?? 300);
        const t = Math.min(1, (performance.now() - a.t0) / dur);
        const e = 1 - Math.pow(1 - t, 3);
        const from = boxOf(a.from);
        const W = c.clientWidth, H = c.clientHeight;
        if (from) {
          if (a.how.transition === 'dissolve') { paint(ctx, from, 0, 1); paint(ctx, cur, 0, e); }
          else if (a.how.transition === 'slide-left') { paint(ctx, from, -W * e, 1); paint(ctx, cur, W * (1 - e), 1); }
          else if (a.how.transition === 'slide-right') { paint(ctx, from, W * e, 1); paint(ctx, cur, -W * (1 - e), 1); }
          else if (a.how.transition === 'slide-up') { paint(ctx, from, 0, 1, -H * e); paint(ctx, cur, 0, 1, H * (1 - e)); }
          else if (a.how.transition === 'slide-down') { paint(ctx, from, 0, 1, H * e); paint(ctx, cur, 0, 1, -H * (1 - e)); }
          else paint(ctx, cur, 0, 1);
        } else paint(ctx, cur, 0, 1);
        if (t < 1) { raf = requestAnimationFrame(draw); return; }
        st.anim = null;
      }
      paint(ctx, cur, 0, 1);
    }
    const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const go = (to: string, how: Interaction | null, push = true) => {
      const st = state.current;
      if (st.frame && push) st.history.push(st.frame);
      const from = st.frame;
      st.frame = to;
      st.scroll = 0;
      st.anim = how && how.transition !== 'instant' && from ? { from, t0: performance.now(), how } : null;
      const url = new URL(location.href);
      url.searchParams.set('frame', to);
      history.replaceState(null, '', url);
      force((n) => n + 1);
      redraw();
    };
    const linkAt = (clientX: number, clientY: number): Interaction | null => {
      const st = state.current;
      const cur = st.frame ? boxOf(st.frame) : null;
      if (!cur) return null;
      const f = fit(cur);
      const r = ref.current!.getBoundingClientRect();
      const x = (clientX - r.left - f.x) / f.s + cur.x, y = (clientY - r.top - f.y) / f.s + cur.y;
      let found = null as Box | null;
      const hit = (b: Box) => {
        if (b.node.visible === false || x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) return;
        found = b;
        b.children.forEach(hit);
      };
      hit(cur);
      for (let b: Box | null = found; b; b = b.parent) if (b.node.onClick?.to && store.get(b.node.onClick.to)) return b.node.onClick;
      return null;
    };
    const c = ref.current!;
    const click = (e: MouseEvent) => { const l = linkAt(e.clientX, e.clientY); if (l) go(l.to, l); };
    const mm = (e: MouseEvent) => { const on = !!linkAt(e.clientX, e.clientY); if (on !== state.current.hover) { state.current.hover = on; c.style.cursor = on ? 'pointer' : 'default'; } };
    const key = (e: KeyboardEvent) => {
      const st = state.current;
      if ((e.key === 'Backspace' || e.key === 'ArrowLeft') && st.history.length) { go(st.history.pop()!, { to: '', transition: 'slide-right', duration: 250 }, false); }
      if (e.key === 'r' || e.key === 'R') { const s = startFrame(); if (s) { st.history = []; go(s, null, false); } }
      if (e.key === 'Escape') navigate(`/files/${fileId}?node=${st.frame ?? ''}`);
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); state.current.scroll += e.deltaY; redraw(); };
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('click', click);
    c.addEventListener('mousemove', mm);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', redraw);
    store.subscribe(() => {
      if (!state.current.frame || !store.get(state.current.frame)) state.current.frame = startFrame();
      setReady(true);
      redraw();
    });
    sync.onInit = () => { if (!state.current.frame) state.current.frame = startFrame(); setReady(true); redraw(); };
    return () => { offFonts(); sync.close(); c.removeEventListener('click', click); c.removeEventListener('wheel', wheel); c.removeEventListener('mousemove', mm); window.removeEventListener('keydown', key); window.removeEventListener('resize', redraw); cancelAnimationFrame(raf); };
  }, [fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = state.current.frame ? store.get(state.current.frame) : null;
  return (
    <div className="present">
      <canvas ref={ref} className="present-canvas" aria-label={cur?.name ? `Prototype: ${cur.name}` : 'Prototype'} />
      <div className="present-bar">
        <span>{cur?.name ?? (ready ? 'This page has no frames to present.' : 'Loading…')}</span>
        <span className="muted small">Click links · ← back · R restart · Esc edit</span>
        <button onClick={() => navigate(`/files/${fileId}?node=${state.current.frame ?? ''}`)}>Edit</button>
      </div>
    </div>
  );
}
