import { ease, poseAt, staggerDelay, type LayerMotion, type PoseNow } from '../doc/motion';
import { PREVIEW_MS } from './controller';
import { useEffect, useRef, useState } from 'react';
import type { Box } from '../doc/layout';
import { hasLayout } from '../doc/layout';
import { drawBoxes } from '../doc/render';
import { bounds, EditorCtl, Rect } from './controller';
import { TextEditor } from './TextEditor';
import { CommentLayer } from './Comments';
import { CanvasScrollbars } from './Scrollbars';
import { between } from '../doc/fractional';
import type { Op } from '../doc/model';
import { endPathEdit, importSvg, movePoint, penDown, penDrag, penFinish, penUp, pointAt, startPathEdit, togglePoint } from './vectors';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const BLUE = '#0d99ff', PURPLE = '#9747ff', GUIDE = '#f24822';

interface Snap { xs: number[]; ys: number[] }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: { x: number; y: number } }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; base: string[] }
  | { kind: 'move'; x0: number; y0: number; items: { id: string; nx: number; ny: number; inLayout: boolean }[]; bbox: Rect; snap: Snap; moved: boolean; guides: { x?: number; y?: number }[]; target: Box | null; insert: { parent: string; index: number; line: Rect } | null; parentId: string }
  | { kind: 'resize'; id: string; handle: Handle; b0: Rect; n0: { x: number; y: number }; inLayout: boolean; text: boolean; moved: boolean }
  | { kind: 'create'; id: string; x0: number; y0: number; text: boolean; moved: boolean; parentOrigin: { x: number; y: number } }
  | { kind: 'pen' }
  | { kind: 'points' };

export function Canvas({ ctl }: { ctl: EditorCtl }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const space = useRef(false);
  const frame = useRef(0);
  const [, force] = useState(0);
  const [cursor, setCursor] = useState('default');

  // ---- drawing
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      frame.current = 0;
      const dpr = window.devicePixelRatio || 1;
      const { w, h } = ctl.viewport;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const page = ctl.store.get(ctl.pageId);
      ctx.fillStyle = (page?.fill?.color as string) ?? '#e5e5e5';
      ctx.fillRect(0, 0, w, h);
      const { zoom, x, y } = ctl.camera;
      ctx.save();
      ctx.scale(zoom, zoom);
      ctx.translate(-x, -y);
      const top = ctl.layout().top;
      const mp = ctl.motionPreview;
      drawBoxes(ctx, top, { images: ctl.images, hideTextOf: ctl.editingText, pose: mp ? (b) => previewPose(b, mp.ids, performance.now() - mp.t0) : undefined });
      ctx.restore();
      overlays(ctx, ctl, top, drag.current);
    };
    ctl.redraw = () => { if (!frame.current) frame.current = requestAnimationFrame(draw); };
    const ro = new ResizeObserver(() => {
      const r = wrap.current!.getBoundingClientRect();
      ctl.viewport = { w: r.width, h: r.height };
      canvas.style.width = r.width + 'px';
      canvas.style.height = r.height + 'px';
      ctl.redraw();
    });
    ro.observe(wrap.current!);
    ctl.redraw();
    const unsub = ctl.subscribe(() => force((n) => n + 1));
    return () => { ro.disconnect(); unsub(); cancelAnimationFrame(frame.current); ctl.redraw = () => {}; };
  }, [ctl]);

  // ---- wheel: pan, or zoom with Ctrl/⌘ (and trackpad pinch, which arrives as Ctrl+wheel)
  useEffect(() => {
    const canvas = ref.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) ctl.zoomAt(e.clientX - r.left, e.clientY - r.top, ctl.camera.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.01)));
      else ctl.setCamera({ ...ctl.camera, x: ctl.camera.x + (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) / ctl.camera.zoom, y: ctl.camera.y + (e.shiftKey && !e.deltaX ? 0 : e.deltaY) / ctl.camera.zoom });
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space' && !isTyping(e)) { if (!space.current) { space.current = true; setCursor('grab'); } e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') { space.current = false; setCursor('default'); } };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => { canvas.removeEventListener('wheel', wheel); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [ctl]);

  const point = (e: React.PointerEvent | React.DragEvent | React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    return { sx, sy, ...ctl.toWorld(sx, sy) };
  };

  const handleAt = (sx: number, sy: number): { id: string; handle: Handle } | null => {
    if (ctl.selection.length !== 1 || !ctl.canEdit) return null;
    const b = ctl.box(ctl.selection[0]);
    if (!b || !b.real) return null;
    for (const h of HANDLES) {
      const p = handlePos(ctl, b, h);
      if (Math.abs(p.x - sx) <= 6 && Math.abs(p.y - sy) <= 6) return { id: b.id, handle: h };
    }
    return null;
  };

  const down = (e: React.PointerEvent) => {
    if (ctl.editingText) return;
    const p = point(e);
    ref.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || space.current || ctl.tool === 'hand') {
      drag.current = { kind: 'pan', sx: p.sx, sy: p.sy, cam: { x: ctl.camera.x, y: ctl.camera.y } };
      setCursor('grabbing');
      return;
    }
    if (e.button !== 0) return;
    if (ctl.tool === 'comment') {
      // A new comment, pinned to the frame under the click (or the page).
      ctl.draftComment = ctl.commentPlaceAt(p.x, p.y);
      ctl.openThread = null;
      ctl.emit();
      return;
    }
    if (ctl.tool === 'pen' && ctl.canEdit) {
      penDown(ctl, p, 8);
      drag.current = { kind: 'pen' };
      ctl.redraw();
      return;
    }
    if (ctl.pathEdit) {
      // Editing points: a point or handle moves; a click elsewhere on the vector keeps editing; anywhere else stops.
      const hit = pointAt(ctl, p.sx, p.sy);
      if (hit) {
        ctl.pathEdit.sel = { s: hit.s, i: hit.i };
        ctl.pathEdit.drag = { ...hit, moved: false };
        ctl.store.begin();
        drag.current = { kind: 'points' };
        ctl.redraw();
        return;
      }
      const vb = ctl.box(ctl.pathEdit.id);
      if (vb && p.x >= vb.x - 4 && p.x <= vb.x + vb.w + 4 && p.y >= vb.y - 4 && p.y <= vb.y + vb.h + 4) { ctl.pathEdit.sel = null; ctl.redraw(); return; }
      endPathEdit(ctl);
    }
    if (ctl.tool !== 'select' && ctl.canEdit) {
      const type = ctl.tool === 'frame' ? 'frame' : ctl.tool === 'rect' ? 'rect' : ctl.tool === 'ellipse' ? 'ellipse' : 'text';
      const parent = ctl.containerAt(p.x, p.y)?.id ?? ctl.pageId;
      ctl.store.begin();
      const id = ctl.createLayer(type, parent, p.x, p.y, type === 'text' ? 100 : 1, type === 'text' ? 20 : 1);
      if (!id) { ctl.store.end(); return; }
      ctl.select([id]);
      drag.current = { kind: 'create', id, x0: p.x, y0: p.y, text: type === 'text', moved: false, parentOrigin: ctl.parentOrigin(parent) };
      return;
    }
    const h = handleAt(p.sx, p.sy);
    if (h) {
      const b = ctl.box(h.id)!;
      const n = ctl.store.get(h.id)!;
      const parent = ctl.store.get(n.parent);
      ctl.store.begin();
      drag.current = { kind: 'resize', id: h.id, handle: h.handle, b0: { x: b.x, y: b.y, w: b.w, h: b.h }, n0: { x: n.x ?? 0, y: n.y ?? 0 }, inLayout: !!parent && hasLayout(parent) && !n.absolute, text: n.type === 'text', moved: false };
      return;
    }
    // Frame labels select top-level frames.
    const label = labelAt(ctl, p.sx, p.sy);
    const picked = label ?? ctl.pickAt(p.x, p.y, e.ctrlKey || e.metaKey);
    if (!picked) {
      drag.current = { kind: 'marquee', x0: p.x, y0: p.y, x1: p.x, y1: p.y, base: e.shiftKey ? ctl.selection : [] };
      if (!e.shiftKey) ctl.select([]);
      return;
    }
    let sel = ctl.selection;
    if (e.shiftKey) sel = sel.includes(picked.id) ? sel.filter((s) => s !== picked.id) : [...sel, picked.id];
    else if (!sel.includes(picked.id)) sel = [picked.id];
    ctl.select(sel);
    if (!ctl.canEdit || e.shiftKey) return;
    let ids = ctl.topSelection().filter((id) => !ctl.store.get(id)?.locked);
    if (!ids.length) return;
    if (e.altKey) { ids = ctl.cloneInPlace(ids); if (ids.length) ctl.select(ids); }
    ctl.store.begin();
    const boxes = ids.map((id) => ctl.box(id)!).filter(Boolean);
    const first = ctl.store.get(ids[0])!;
    const parentBox = ctl.box(first.parent);
    const siblings = (parentBox ? parentBox.children : ctl.layout().top).filter((s) => !ids.includes(s.id) && s.node.visible !== false);
    const snapBoxes = parentBox ? [...siblings, parentBox] : siblings;
    drag.current = {
      kind: 'move', x0: p.x, y0: p.y, moved: false, guides: [], target: null, insert: null, parentId: first.parent!,
      items: ids.map((id) => { const n = ctl.store.get(id)!; const par = ctl.store.get(n.parent); return { id, nx: n.x ?? 0, ny: n.y ?? 0, inLayout: !!par && hasLayout(par) && !n.absolute }; }),
      bbox: bounds(boxes)!,
      snap: { xs: snapBoxes.flatMap((s) => [s.x, s.x + s.w / 2, s.x + s.w]), ys: snapBoxes.flatMap((s) => [s.y, s.y + s.h / 2, s.y + s.h]) },
    };
  };

  const move = (e: React.PointerEvent) => {
    const p = point(e);
    ctl.sync.presence({ cursor: { x: p.x, y: p.y }, page: ctl.pageId });
    const d = drag.current;
    if (d?.kind === 'pen' || (!d && ctl.tool === 'pen' && ctl.pen)) { penDrag(ctl, p); ctl.redraw(); if (!d) setCursor('crosshair'); return; }
    if (d?.kind === 'points') { movePoint(ctl, p, e.altKey); return; }
    if (!d && ctl.pathEdit) { setCursor(pointAt(ctl, p.sx, p.sy) ? 'pointer' : 'default'); return; }
    if (!d) {
      if (ctl.tool === 'select' && !space.current) {
        const h = handleAt(p.sx, p.sy);
        setCursor(h ? cursorFor(h.handle) : 'default');
        const hov = labelAt(ctl, p.sx, p.sy) ?? ctl.pickAt(p.x, p.y, e.ctrlKey || e.metaKey);
        if ((hov?.id ?? null) !== ctl.hover) { ctl.hover = hov?.id ?? null; ctl.redraw(); }
      } else setCursor(space.current || ctl.tool === 'hand' ? 'grab' : 'crosshair');
      return;
    }
    const z = ctl.camera.zoom;
    if (d.kind === 'pan') { ctl.setCamera({ ...ctl.camera, x: d.cam.x - (p.sx - d.sx) / z, y: d.cam.y - (p.sy - d.sy) / z }); return; }
    if (d.kind === 'marquee') {
      d.x1 = p.x; d.y1 = p.y;
      const r = norm(d.x0, d.y0, d.x1, d.y1);
      // Marquee picks top-level layers, or the children of a frame it starts inside.
      const inside = ctl.layout().top.find((t) => isFrameBox(t) && d.x0 > t.x && d.y0 > t.y && d.x0 < t.x + t.w && d.y0 < t.y + t.h);
      const candidates = inside ? inside.children : ctl.layout().top;
      const hit = candidates.filter((b) => b.node.visible !== false && !b.node.locked && b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y).map((b) => b.id);
      ctl.selection = [...new Set([...d.base, ...hit])];
      ctl.emit();
      ctl.redraw();
      return;
    }
    if (d.kind === 'create') {
      let w = p.x - d.x0, h = p.y - d.y0;
      if (Math.abs(w) < 2 && Math.abs(h) < 2 && !d.moved) return;
      d.moved = true;
      if (e.shiftKey) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * s; h = Math.sign(h || 1) * s; }
      const r = norm(d.x0, d.y0, d.x0 + w, d.y0 + h);
      const props: Record<string, unknown> = { x: Math.round(r.x - d.parentOrigin.x), y: Math.round(r.y - d.parentOrigin.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) };
      if (d.text) props.textSize = 'fixed';
      ctl.store.change([{ op: 'set', id: d.id, props }]);
      return;
    }
    if (d.kind === 'resize') {
      d.moved = true;
      const dx = p.x - (d.b0.x + (d.handle.includes('w') ? 0 : d.handle.includes('e') ? d.b0.w : d.b0.w / 2));
      const dy = p.y - (d.b0.y + (d.handle.includes('n') ? 0 : d.handle.includes('s') ? d.b0.h : d.b0.h / 2));
      let { x, y, w, h } = d.b0;
      if (d.handle.includes('e')) w += dx;
      if (d.handle.includes('w')) { x += dx; w -= dx; }
      if (d.handle.includes('s')) h += dy;
      if (d.handle.includes('n')) { y += dy; h -= dy; }
      if (e.shiftKey && d.handle.length === 2 && d.b0.w > 0 && d.b0.h > 0) {
        const ratio = d.b0.w / d.b0.h;
        if (Math.abs(w / d.b0.w) > Math.abs(h / d.b0.h)) { const nh = w / ratio; if (d.handle.includes('n')) y += h - nh; h = nh; }
        else { const nw = h * ratio; if (d.handle.includes('w')) x += w - nw; w = nw; }
      }
      if (w < 0) { x += w; w = -w; }
      if (h < 0) { y += h; h = -h; }
      const props: Record<string, unknown> = { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
      if (!d.inLayout) { props.x = Math.round(d.n0.x + x - d.b0.x); props.y = Math.round(d.n0.y + y - d.b0.y); }
      const horiz = d.handle !== 'n' && d.handle !== 's', vert = d.handle !== 'e' && d.handle !== 'w';
      const node = ctl.store.get(d.id)!;
      if (horiz && node.sizeX && node.sizeX !== 'fixed') props.sizeX = 'fixed';
      if (vert && node.sizeY && node.sizeY !== 'fixed') props.sizeY = 'fixed';
      if (d.text) props.textSize = vert ? 'fixed' : 'auto-height';
      ctl.store.change([{ op: 'set', id: d.id, props }]);
      return;
    }
    if (d.kind === 'move') {
      let dx = p.x - d.x0, dy = p.y - d.y0;
      if (!d.moved && Math.hypot(dx, dy) * z < 3) return;
      d.moved = true;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      // Snap the selection's edges and centre to nearby layers' edges and centres.
      d.guides = [];
      const tol = 6 / z;
      const b = { ...d.bbox, x: d.bbox.x + dx, y: d.bbox.y + dy };
      const sx = snapTo([b.x, b.x + b.w / 2, b.x + b.w], d.snap.xs, tol);
      const sy = snapTo([b.y, b.y + b.h / 2, b.y + b.h], d.snap.ys, tol);
      if (sx && !e.altKey) { dx += sx.delta; d.guides.push({ x: sx.at }); }
      if (sy && !e.altKey) { dy += sy.delta; d.guides.push({ y: sy.at }); }
      // Where it would land: the container under the pointer (not the moved layers themselves).
      const moving = new Set(d.items.map((i) => i.id));
      const target = ctl.containerAt(p.x, p.y, moving);
      d.target = target;
      d.insert = null;
      const targetId = target?.id ?? ctl.pageId;
      const tnode = ctl.store.get(targetId)!;
      if (hasLayout(tnode) && !d.items.every((i) => ctl.store.get(i.id)?.absolute)) {
        const row = tnode.layout === 'row';
        const kids = (target!.children).filter((c) => !moving.has(c.id) && !c.node.absolute && c.node.visible !== false);
        let index = kids.length;
        for (let i = 0; i < kids.length; i++) { const k = kids[i]; if ((row ? p.x : p.y) < (row ? k.x + k.w / 2 : k.y + k.h / 2)) { index = i; break; } }
        const before = kids[index - 1], after = kids[index];
        const at = row
          ? (before && after ? (before.x + before.w + after.x) / 2 : after ? after.x - 2 : before ? before.x + before.w + 2 : target!.x + (tnode.padL ?? 0))
          : (before && after ? (before.y + before.h + after.y) / 2 : after ? after.y - 2 : before ? before.y + before.h + 2 : target!.y + (tnode.padT ?? 0));
        d.insert = { parent: targetId, index, line: row ? { x: at, y: target!.y + (tnode.padT ?? 0), w: 0, h: target!.h - (tnode.padT ?? 0) - (tnode.padB ?? 0) } : { x: target!.x + (tnode.padL ?? 0), y: at, w: target!.w - (tnode.padL ?? 0) - (tnode.padR ?? 0), h: 0 } };
        d.guides = [];
      }
      const ops: Op[] = d.items.filter((i) => !i.inLayout && !d.insert).map((i) => ({ op: 'set', id: i.id, props: { x: Math.round(i.nx + dx), y: Math.round(i.ny + dy) } }));
      if (ops.length) ctl.store.change(ops); else ctl.redraw();
    }
  };

  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const p = point(e);
    if (d.kind === 'pan') { setCursor(space.current || ctl.tool === 'hand' ? 'grab' : 'default'); return; }
    if (d.kind === 'pen') { penUp(ctl); ctl.redraw(); return; }
    if (d.kind === 'points') { if (ctl.pathEdit) ctl.pathEdit.drag = null; ctl.store.end(); ctl.redraw(); return; }
    if (d.kind === 'marquee') { ctl.select(ctl.selection); return; }
    if (d.kind === 'create') {
      if (!d.moved) {
        const size = ctl.tool === 'frame' ? { w: 100, h: 100 } : ctl.tool === 'text' ? null : { w: 100, h: 100 };
        if (size) ctl.store.change([{ op: 'set', id: d.id, props: size }]);
      }
      ctl.store.end();
      if (d.text) { ctl.editingText = d.id; ctl.emit(); ctl.redraw(); }
      ctl.setTool('select');
      return;
    }
    if (d.kind === 'resize') { ctl.store.end(); return; }
    if (d.kind === 'move') {
      if (d.moved) {
        const targetId = d.insert?.parent ?? d.target?.id ?? ctl.pageId;
        const moving = new Set(d.items.map((i) => i.id));
        const ops: Op[] = [];
        const tnode = ctl.store.get(targetId)!;
        if (d.insert) {
          let key = ctl.keyAt(targetId, d.insert.index, moving);
          const kids = ctl.store.children(targetId).filter((k) => !moving.has(k.id));
          const nextKey = kids[d.insert.index]?.key ?? null;
          for (const i of d.items) {
            ops.push({ op: 'move', id: i.id, parent: targetId, key });
            key = between(key, nextKey);
          }
        } else if (targetId !== d.parentId && !hasLayout(tnode)) {
          // Into another frame (or out to the page), staying where it is on screen.
          const o = ctl.parentOrigin(targetId);
          let key: string | null = ctl.store.children(targetId).at(-1)?.key ?? null;
          for (const i of d.items) {
            const b = ctl.box(i.id)!;
            key = between(key, null);
            // Layers in an auto layout frame didn't follow the pointer, so they land where it was let go.
            const x = i.inLayout ? p.x - b.w / 2 : b.x, y = i.inLayout ? p.y - b.h / 2 : b.y;
            ops.push({ op: 'move', id: i.id, parent: targetId, key });
            ops.push({ op: 'set', id: i.id, props: { x: Math.round(x - o.x), y: Math.round(y - o.y) } });
          }
        } else if (hasLayout(ctl.store.get(d.parentId)!) && targetId !== d.parentId) {
          // Out of an auto layout frame: keep the spot it was dropped at.
          const o = ctl.parentOrigin(targetId);
          for (const i of d.items) {
            const b = ctl.box(i.id)!;
            ops.push({ op: 'move', id: i.id, parent: targetId, key: ctl.endKey(targetId) });
            ops.push({ op: 'set', id: i.id, props: { x: Math.round(p.x - o.x - b.w / 2), y: Math.round(p.y - o.y - b.h / 2) } });
          }
        }
        if (ops.length) ctl.store.change(ops);
      }
      ctl.store.end();
      d.guides = [];
      ctl.redraw();
    }
  };

  const dbl = (e: React.MouseEvent) => {
    const p = point(e);
    if (ctl.tool === 'pen') { penFinish(ctl); return; }
    if (ctl.pathEdit) {
      const hit = pointAt(ctl, p.sx, p.sy);
      if (hit?.part === 'anchor') { ctl.store.begin(); togglePoint(ctl, hit.s, hit.i); ctl.store.end(); }
      return;
    }
    const sel = ctl.selection.length === 1 ? ctl.box(ctl.selection[0]) : null;
    // Double-click a vector (or a rectangle or ellipse, which becomes one) to edit its points.
    if (sel?.real && ctl.canEdit && (sel.node.type === 'vector') && p.x >= sel.x && p.x <= sel.x + sel.w && p.y >= sel.y && p.y <= sel.y + sel.h) { startPathEdit(ctl, sel.id); return; }
    if (sel?.node.type === 'text' && p.x >= sel.x && p.x <= sel.x + sel.w && p.y >= sel.y && p.y <= sel.y + sel.h) {
      if (ctl.canEdit) { ctl.editingText = sel.id; ctl.emit(); ctl.redraw(); }
      return;
    }
    // Go one level in: the layer under the pointer inside the selected container or instance.
    const deep = ctl.deepestAt(p.x, p.y, (c) => c.node.locked === true);
    if (!deep) return;
    const chain: Box[] = [];
    for (let c: Box | null = deep; c; c = c.parent) chain.unshift(c);
    const i = sel ? chain.indexOf(sel) : -1;
    const next = i >= 0 ? chain[i + 1] : null;
    if (next) {
      ctl.select([next.id]);
      if (next.node.type === 'text' && next.id === deep.id && ctl.canEdit) { ctl.editingText = next.id; ctl.emit(); ctl.redraw(); }
    } else if (deep.node.type === 'text' && ctl.canEdit) { ctl.select([deep.id]); ctl.editingText = deep.id; ctl.emit(); ctl.redraw(); }
  };

  return (
    <div ref={wrap} className="canvas-wrap"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-atelier-component')) e.preventDefault(); }}
      onDrop={(e) => {
        e.preventDefault();
        const p = point(e);
        const comp = e.dataTransfer.getData('application/x-atelier-component');
        if (comp) { ctl.createInstance(comp, p); return; }
        for (const f of Array.from(e.dataTransfer.files)) {
          if (f.type === 'image/svg+xml' || f.name.toLowerCase().endsWith('.svg')) void f.text().then((t) => importSvg(ctl, t, p, f.name.replace(/\.svg$/i, '')));
          else if (f.type.startsWith('image/')) void ctl.addImage(f, p);
        }
      }}>
      <canvas ref={ref} className="canvas" style={{ cursor }} tabIndex={0} aria-label="Design canvas"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={dbl}
        onPointerLeave={() => { ctl.sync.presence({ cursor: null }); if (ctl.hover) { ctl.hover = null; ctl.redraw(); } }}
        onContextMenu={(e) => e.preventDefault()} />
      {ctl.editingText && <TextEditor ctl={ctl} id={ctl.editingText} />}
      <CommentLayer ctl={ctl} />
      <CanvasScrollbars ctl={ctl} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- overlays
function overlays(ctx: CanvasRenderingContext2D, ctl: EditorCtl, top: Box[], d: Drag | null) {
  const s = (x: number, y: number) => ctl.toScreen(x, y);
  const rectOf = (b: Rect) => { const a = s(b.x, b.y); return { x: a.x, y: a.y, w: b.w * ctl.camera.zoom, h: b.h * ctl.camera.zoom }; };
  const outline = (b: Rect, color: string, width = 1) => { const r = rectOf(b); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w), Math.round(r.h)); };
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  // Names above top-level frames and components.
  for (const b of top) {
    if (!isFrameBox(b) || b.node.visible === false) continue;
    const r = rectOf(b);
    if (r.w < 20) continue;
    const comp = b.node.type === 'component';
    ctx.fillStyle = ctl.selection.includes(b.id) ? BLUE : comp ? PURPLE : '#666';
    ctx.fillText(truncate(ctx, (comp ? '❖ ' : '') + (b.node.name ?? ''), r.w), r.x, r.y - 5);
  }
  // Prototype links.
  if (ctl.tab === 'prototype') {
    for (const b of ctl.layout().L.boxes.values()) {
      const to = b.node.onClick?.to && ctl.box(b.node.onClick.to);
      if (!to) continue;
      const a = rectOf(b), t = rectOf(to);
      outline(b, BLUE, 1);
      arrow(ctx, a.x + a.w, a.y + a.h / 2, t.x, t.y + Math.min(20, t.h / 2), BLUE);
    }
  }
  // Other people's selections and cursors.
  for (const peer of ctl.sync.peers.values()) {
    const pr = peer.presence;
    if (!pr || pr.page !== ctl.pageId) continue;
    for (const id of pr.selection ?? []) { const b = ctl.box(id); if (b) outline(b, peer.color, 2); }
    if (pr.cursor) {
      const c = s(pr.cursor.x, pr.cursor.y);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.fillStyle = peer.color;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 16); ctx.lineTo(4.5, 12); ctx.lineTo(8, 19); ctx.lineTo(10.5, 18); ctx.lineTo(7.5, 11); ctx.lineTo(13, 11); ctx.closePath();
      ctx.fill(); ctx.stroke();
      const name = peer.name;
      const w = ctx.measureText(name).width + 10;
      ctx.beginPath(); ctx.roundRect(12, 18, w, 18, 4); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(name, 17, 31);
      ctx.restore();
    }
  }
  // The pen's path so far, and the point being edited.
  if (ctl.pen) drawPen(ctx, ctl);
  if (ctl.pathEdit) drawPoints(ctx, ctl);
  // Hover and selection.
  const hov = ctl.hover && !ctl.selection.includes(ctl.hover) ? ctl.box(ctl.hover) : null;
  if (hov && !d) outline(hov, hov.node.type === 'component' || hov.node.type === 'instance' ? PURPLE : BLUE, 1.5);
  const sel = ctl.selectedBoxes();
  for (const b of sel) outline(b, isCompish(b) ? PURPLE : BLUE, 1.5);
  if (sel.length > 1) outline(bounds(sel)!, BLUE, 1);
  if (sel.length === 1 && !ctl.editingText && d?.kind !== 'move' && !ctl.pathEdit) {
    const b = sel[0];
    if (b.real && ctl.canEdit) {
      for (const h of HANDLES) {
        const p = handlePos(ctl, b, h);
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = isCompish(b) ? PURPLE : BLUE;
        ctx.lineWidth = 1;
        ctx.fillRect(Math.round(p.x) - 3.5, Math.round(p.y) - 3.5, 7, 7);
        ctx.strokeRect(Math.round(p.x) - 3.5, Math.round(p.y) - 3.5, 7, 7);
      }
    }
    const r = rectOf(b);
    const label = `${round(b.w)} × ${round(b.h)}`;
    const w = ctx.measureText(label).width + 8;
    ctx.fillStyle = isCompish(b) ? PURPLE : BLUE;
    ctx.beginPath(); ctx.roundRect(r.x + r.w / 2 - w / 2, r.y + r.h + 6, w, 16, 3); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, r.x + r.w / 2 - w / 2 + 4, r.y + r.h + 18);
  }
  if (d?.kind === 'marquee') {
    const r = rectOf(norm(d.x0, d.y0, d.x1, d.y1));
    ctx.fillStyle = 'rgba(13,153,255,0.08)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = BLUE; ctx.lineWidth = 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
  }
  if (d?.kind === 'move' && d.moved) {
    ctx.strokeStyle = GUIDE; ctx.lineWidth = 1;
    for (const g of d.guides) {
      ctx.beginPath();
      if (g.x !== undefined) { const x = Math.round(s(g.x, 0).x) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, ctl.viewport.h); }
      if (g.y !== undefined) { const y = Math.round(s(0, g.y).y) + 0.5; ctx.moveTo(0, y); ctx.lineTo(ctl.viewport.w, y); }
      ctx.stroke();
    }
    if (d.target && d.target.id !== d.parentId) outline(d.target, BLUE, 2);
    if (d.insert) {
      const r = rectOf(d.insert.line);
      ctx.fillStyle = BLUE;
      if (r.w === 0) ctx.fillRect(r.x - 1, r.y, 2, r.h); else ctx.fillRect(r.x, r.y - 1, r.w, 2);
    }
    for (const id of d.items.map((i) => i.id)) { const b = ctl.box(id); if (b) outline(b, BLUE, 1.5); }
  }
}

function drawPen(ctx: CanvasRenderingContext2D, ctl: EditorCtl) {
  const pen = ctl.pen!;
  const s = (p: { x: number; y: number }) => ctl.toScreen(p.x, p.y);
  const a = pen.anchors;
  ctx.save();
  ctx.strokeStyle = BLUE; ctx.lineWidth = 1.5;
  ctx.beginPath();
  const p0 = s(a[0]);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < a.length; i++) {
    const prev = a[i - 1], cur = a[i];
    const c1 = s(prev.out ?? prev), c2 = s(cur.in ?? cur), q = s(cur);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, q.x, q.y);
  }
  if (pen.hover && !pen.dragging) { const last = a[a.length - 1]; const c1 = s(last.out ?? last), q = s(pen.hover); ctx.quadraticCurveTo(c1.x, c1.y, q.x, q.y); }
  ctx.stroke();
  const last = a[a.length - 1];
  for (const h of [last.in, last.out]) if (h) { const q = s(h), o = s(last); ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(q.x, q.y); ctx.stroke(); ctx.beginPath(); ctx.arc(q.x, q.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); }
  a.forEach((p, i) => { const q = s(p); ctx.fillStyle = i === 0 && a.length > 1 ? BLUE : '#fff'; ctx.fillRect(q.x - 3.5, q.y - 3.5, 7, 7); ctx.strokeRect(q.x - 3.5, q.y - 3.5, 7, 7); });
  ctx.restore();
}

function drawPoints(ctx: CanvasRenderingContext2D, ctl: EditorCtl) {
  const e = ctl.pathEdit!;
  const s = (p: { x: number; y: number }) => ctl.toScreen(p.x, p.y);
  ctx.save();
  ctx.strokeStyle = BLUE; ctx.lineWidth = 1;
  for (const sub of e.subs) {
    if (!sub.anchors.length) continue;
    ctx.beginPath();
    const a = sub.anchors, p0 = s(a[0]);
    ctx.moveTo(p0.x, p0.y);
    const n = a.length + (sub.closed ? 1 : 0);
    for (let i = 1; i < n; i++) {
      const prev = a[i - 1], cur = a[i % a.length];
      const c1 = s(prev.out ?? prev), c2 = s(cur.in ?? cur), q = s(cur);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, q.x, q.y);
    }
    ctx.stroke();
  }
  e.subs.forEach((sub, si) => sub.anchors.forEach((a, i) => {
    const chosen = e.sel?.s === si && e.sel.i === i;
    const q = s(a);
    if (chosen) for (const h of [a.in, a.out]) if (h) {
      const hq = s(h);
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(hq.x, hq.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(hq.x, hq.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = chosen ? BLUE : '#fff';
    ctx.fillRect(q.x - 3.5, q.y - 3.5, 7, 7);
    ctx.strokeRect(q.x - 3.5, q.y - 3.5, 7, 7);
  }));
  ctx.restore();
}

function handlePos(ctl: EditorCtl, b: Rect, h: Handle) {
  const p = ctl.toScreen(b.x, b.y);
  const w = b.w * ctl.camera.zoom, hh = b.h * ctl.camera.zoom;
  const x = h.includes('w') ? p.x : h.includes('e') ? p.x + w : p.x + w / 2;
  const y = h.includes('n') ? p.y : h.includes('s') ? p.y + hh : p.y + hh / 2;
  return { x, y };
}

function labelAt(ctl: EditorCtl, sx: number, sy: number): Box | null {
  for (const b of [...ctl.layout().top].reverse()) {
    if (!isFrameBox(b) || b.node.visible === false || b.node.locked) continue;
    const p = ctl.toScreen(b.x, b.y);
    if (sx >= p.x && sx <= p.x + Math.min(b.w * ctl.camera.zoom, 200) && sy >= p.y - 18 && sy < p.y) return b;
  }
  return null;
}

function snapTo(edges: number[], targets: number[], tol: number) {
  let best: { delta: number; at: number } | null = null;
  for (const e of edges) for (const t of targets) { const dlt = t - e; if (Math.abs(dlt) <= tol && (!best || Math.abs(dlt) < Math.abs(best.delta))) best = { delta: dlt, at: t }; }
  return best;
}

function arrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string) {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.5;
  const mx = (x1 + x2) / 2;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(mx, y1, mx, y2, x2, y2); ctx.stroke();
  const ang = Math.atan2(y2 - y2, x2 - mx);
  ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - 8 * Math.cos(ang - 0.4), y2 - 8 * Math.sin(ang - 0.4)); ctx.lineTo(x2 - 8 * Math.cos(ang + 0.4), y2 - 8 * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(x1, y1, 3, 0, Math.PI * 2); ctx.fill();
}

const isFrameBox = (b: Box) => b.node.type === 'frame' || b.node.type === 'component' || b.node.type === 'instance';
const isCompish = (b: Box) => b.node.type === 'component' || b.node.type === 'instance' || !b.real;
const norm = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
const round = (n: number) => Math.round(n * 100) / 100;
const cursorFor = (h: Handle) => ({ n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' })[h];
function truncate(ctx: CanvasRenderingContext2D, t: string, max: number) {
  if (ctx.measureText(t).width <= max) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
export function isTyping(e: KeyboardEvent | ClipboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/**
 * The preview's timeline for a layer: its appear effect (with its delay), then 400 ms later a hover in and out, then a press.
 */
function previewPose(b: Box, ids: Set<string>, t: number): PoseNow | null {
  const m = b.node.motion as LayerMotion | undefined;
  if (!m || !ids.has(b.id)) return null;
  const extra = b.parent ? staggerDelay(b.parent.node.motion as LayerMotion | undefined, b.parent.children, b) : 0;
  const appearEnd = m.appear ? (m.appear.delay ?? 0) + extra + (m.appear.duration ?? 500) * (m.appear.ease === 'spring' ? 1.6 : 1) + 300 : 0;
  const ramp = (start: number, len: number, hold: number, kind: 'out' | 'spring' = 'out') => {
    const x = t - start;
    if (x <= 0 || x >= len * 2 + hold) return 0;
    return x < len ? ease(kind, x / len) : x < len + hold ? 1 : 1 - ease('out', (x - len - hold) / len);
  };
  const ht = m.hover?.duration ?? 200, pt = m.press?.duration ?? 120;
  const hover = m.hover ? ramp(appearEnd, ht, 600, m.hover.ease) : 0;
  const press = m.press ? ramp(appearEnd + (m.hover ? ht * 2 + 700 : 0), pt, 250, m.press.ease) : 0;
  // A scroll effect: as if the page scrolled it through the window over the preview.
  const scroll = m.scroll ? Math.min(1, t / (PREVIEW_MS - 200)) : null;
  return poseAt(m, t, hover, press, scroll, extra);
}
