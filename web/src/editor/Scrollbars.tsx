// Scroll bars on the canvas: how much of the page's layers is in view, and where. Drag a thumb to pan; click the track to
// move a screenful that way. They show only when something is out of view.
import { useRef } from 'react';
import { bounds, type EditorCtl } from './controller';

const BAR = 10;      // thickness, px
const MIN = 24;      // smallest thumb, px

interface Range { start: number; size: number }

/** The scrollable extent on one axis (content plus some room around it, and always the part in view), in world units. */
function extent(content: Range | null, view: Range): Range {
  const margin = view.size / 2;
  const lo = Math.min(view.start, content ? content.start - margin : view.start);
  const hi = Math.max(view.start + view.size, content ? content.start + content.size + margin : view.start + view.size);
  return { start: lo, size: hi - lo };
}

function Bar({ ctl, axis, content, track }: { ctl: EditorCtl; axis: 'x' | 'y'; content: Range | null; track: number }) {
  const drag = useRef<{ p0: number; cam0: number; scale: number } | null>(null);
  const z = ctl.camera.zoom;
  const view: Range = axis === 'x' ? { start: ctl.camera.x, size: ctl.viewport.w / z } : { start: ctl.camera.y, size: ctl.viewport.h / z };
  const all = extent(content, view);
  // Nothing out of view on this axis: no bar.
  if (!content || (content.start >= view.start && content.start + content.size <= view.start + view.size)) return null;
  const len = Math.max(MIN, (view.size / all.size) * track);
  const pos = ((view.start - all.start) / all.size) * (track - len) / Math.max(1e-9, 1 - view.size / all.size);
  const set = (start: number) => ctl.setCamera(axis === 'x' ? { ...ctl.camera, x: start } : { ...ctl.camera, y: start });
  // World units per pixel of thumb movement.
  const scale = (all.size - view.size) / Math.max(1, track - len);
  const label = axis === 'x' ? 'Scroll the canvas sideways' : 'Scroll the canvas up and down';
  return (
    <div className={`canvas-scroll ${axis}`} style={axis === 'x' ? { width: track } : { height: track }}
      onPointerDown={(e) => {
        // On the track (not the thumb): a screenful towards the click.
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        const at = axis === 'x' ? e.clientX - r.left : e.clientY - r.top;
        set(view.start + (at < pos ? -0.9 : 0.9) * view.size);
      }}>
      <div className="canvas-thumb" role="scrollbar" aria-label={label} aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((pos / Math.max(1, track - len)) * 100)}
        style={axis === 'x' ? { left: pos, width: len } : { top: pos, height: len }}
        onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { p0: axis === 'x' ? e.clientX : e.clientY, cam0: view.start, scale }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) set(d.cam0 + ((axis === 'x' ? e.clientX : e.clientY) - d.p0) * d.scale); }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
    </div>
  );
}

export function CanvasScrollbars({ ctl }: { ctl: EditorCtl }) {
  const top = ctl.layout().top.filter((b) => b.node.visible !== false);
  const b = bounds(top);
  const content = b ? { x: { start: b.x, size: b.w }, y: { start: b.y, size: b.h } } : null;
  const w = ctl.viewport.w, h = ctl.viewport.h;
  return (
    <>
      <Bar ctl={ctl} axis="x" content={content?.x ?? null} track={w - BAR - 4} />
      <Bar ctl={ctl} axis="y" content={content?.y ?? null} track={h - BAR - 4} />
    </>
  );
}
