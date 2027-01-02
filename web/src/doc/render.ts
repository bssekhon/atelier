// Draws laid-out boxes on a 2D canvas (the editor, thumbnails, PNG export and the present view all use this).
import { fontsRevision } from './fonts';
import { assetUrl } from '../api';
import { runFont, type Box } from './layout';
import { runsOf, segments } from './runs';
import type { PoseNow } from './motion';
import { BLEND_MODES, blurOf, canvasPaint, shadowsOf } from './effects';
import { segsOf, tracePath } from './path';

export class ImageCache {
  private images = new Map<string, HTMLImageElement>();
  constructor(private onLoad: () => void) {}
  get(id: string): HTMLImageElement | null {
    let img = this.images.get(id);
    if (!img) {
      img = new Image();
      img.onload = () => this.onLoad();
      img.src = assetUrl(id);
      this.images.set(id, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }
  /** Waits for every image the boxes use (before an export). */
  async ready(boxes: Box[]) {
    const ids = new Set<string>();
    const visit = (b: Box) => { if (b.node.type === 'image' && b.node.assetId) ids.add(b.node.assetId); b.children.forEach(visit); };
    boxes.forEach(visit);
    await Promise.all([...ids].map((id) => new Promise<void>((res) => {
      const img = this.get(id) ?? this.images.get(id)!;
      if (img.complete) res(); else { img.addEventListener('load', () => res(), { once: true }); img.addEventListener('error', () => res(), { once: true }); }
    })));
  }
}

export interface DrawOptions {
  images: ImageCache;
  /** A box not to draw the text of (it's being edited in place). */
  hideTextOf?: string | null;
  /** Motion being played (the presentation, or a preview): a layer's pose now, added to how it's designed. */
  pose?: (b: Box) => PoseNow | null;
}

export function shapePath(ctx: CanvasRenderingContext2D, b: Box, begin = true) {
  if (begin) ctx.beginPath();
  if (b.node.type === 'vector') {
    const vw = b.node.vw || b.w || 1, vh = b.node.vh || b.h || 1;
    tracePath(ctx, segsOf(b.node.path), b.x, b.y, b.w / vw, b.h / vh);
    return;
  }
  if (b.node.type === 'ellipse') {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    ctx.moveTo(cx + Math.max(0, b.w / 2), cy);
    ctx.ellipse(cx, cy, Math.max(0, b.w / 2), Math.max(0, b.h / 2), 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  const r = Math.max(0, Math.min(b.node.radius ?? 0, b.w / 2, b.h / 2));
  if (r > 0) ctx.roundRect(b.x, b.y, b.w, b.h, r); else ctx.rect(b.x, b.y, b.w, b.h);
}

/** The box grown (or shrunk, for a negative d) by d on every side, corners following as CSS spread does. */
function inflate(b: Box, d: number): Box {
  if (b.node.type === 'vector') return b;
  const w = Math.max(0, b.w + d * 2), h = Math.max(0, b.h + d * 2);
  const r = b.node.radius ?? 0;
  return { ...b, x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h, node: { ...b.node, radius: r > 0 ? Math.max(0, r + d) : 0 } };
}

export function drawBoxes(ctx: CanvasRenderingContext2D, boxes: Box[], o: DrawOptions) {
  // A mask isn't drawn: its shape clips the layers above it in the same parent (up to the next mask).
  let open = 0;
  for (const b of boxes) {
    if (isMask(b)) {
      // Each mask starts again: the layers above it are clipped by it alone.
      if (open) { ctx.restore(); open--; }
      ctx.save();
      open++;
      shapePath(ctx, b);
      ctx.clip(b.node.type === 'vector' && b.node.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
      continue;
    }
    drawBox(ctx, b, o);
  }
  while (open--) ctx.restore();
}

/** Layers that can be a mask: shapes (rectangles, ellipses, vectors) and frames, by their outline. */
export function isMask(b: Box) {
  return b.node.mask === true && b.node.visible !== false && ['rect', 'ellipse', 'vector', 'frame'].includes(b.node.type);
}

const scaleOf = (ctx: CanvasRenderingContext2D) => { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; };
// Shadows are cast by a copy drawn this far off to the side (in device pixels), so only the shadow lands on the page.
const OFF = 100000;
const FAR = 1e6;

function drawBox(ctx: CanvasRenderingContext2D, b: Box, o: DrawOptions) {
  const n = b.node;
  if (n.visible === false) return;
  ctx.save();
  ctx.globalAlpha *= n.opacity ?? 1;
  const pose = o.pose?.(b);
  let poseBlur = 0;
  if (pose) {
    // As CSS transforms do: moved, then turned and scaled about the layer's centre; its children go with it.
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    ctx.translate(pose.x + cx, pose.y + cy);
    if (pose.rotate) ctx.rotate((pose.rotate * Math.PI) / 180);
    if (pose.scale !== 1) ctx.scale(pose.scale, pose.scale);
    ctx.translate(-cx, -cy);
    ctx.globalAlpha *= Math.max(0, Math.min(1, pose.opacity));
    poseBlur = pose.blur;
  }
  if (n.blend && n.blend !== 'normal' && (BLEND_MODES as readonly string[]).includes(n.blend)) ctx.globalCompositeOperation = n.blend as GlobalCompositeOperation;
  const blur = blurOf(n, 'layer-blur') + poseBlur;
  if (blur > 0) ctx.filter = `blur(${blur * scaleOf(ctx)}px)`;
  if (n.type === 'text') {
    if (o.hideTextOf !== b.id && b.lines) {
      ctx.font = b.font!;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${n.letterSpacing ?? 0}px`;
      ctx.globalAlpha *= n.fill?.opacity ?? 1;
      const runs = runsOf(n);
      const all = n.text ?? '';
      const ls = n.letterSpacing ?? 0;
      // Mixed styles: each piece of a line in its run's font and colour, with its underline or strike-through.
      const text = (paint?: string | CanvasGradient | CanvasPattern, shadow = false) => {
        for (const l of b.lines!) {
          const mid = l.y + b.lineHeight! / 2;
          if (!runs.length) { ctx.fillText(l.text, l.x, mid); continue; }
          let x = l.x;
          for (const p of segments(runs, l.start, l.start + l.text.length)) {
            const piece = all.slice(p.a, p.b);
            const f = p.run ? runFont(n, p.run) : b.font!;
            ctx.font = f;
            const w = canvasMeasurer.width(piece, f) + ls * piece.length;
            ctx.save();
            if (!shadow && p.run?.color) ctx.fillStyle = p.run.color;
            else if (paint) ctx.fillStyle = paint;
            ctx.fillText(piece, x, mid);
            const size = n.fontSize ?? 16, t = Math.max(1, size / 14);
            if (p.run?.underline) ctx.fillRect(x, mid + size * 0.38, w - ls, t);
            if (p.run?.strike) ctx.fillRect(x, mid - t / 2 + size * 0.02, w - ls, t);
            ctx.restore();
            x += w;
          }
          ctx.font = b.font!;
        }
      };
      for (const e of [...shadowsOf(n, 'drop')].reverse()) {
        ctx.save();
        setShadow(ctx, e, OFF);
        ctx.translate(-OFF / scaleOf(ctx), 0);
        ctx.fillStyle = '#000';
        text(undefined, true);
        ctx.restore();
      }
      ctx.save();
      ctx.fillStyle = n.fill ? canvasPaint(ctx, n.fill, b) : '#000000';
      text(ctx.fillStyle);
      ctx.restore();
    }
    ctx.restore();
    return;
  }
  const hasFill = !!n.fill;
  const drops = shadowsOf(n, 'drop');
  if (drops.length && (hasFill || n.type === 'image' || n.stroke)) {
    // Outside the shape only, as box-shadow: a see-through fill doesn't show its own shadow.
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x - FAR, b.y - FAR, b.w + FAR * 2, b.h + FAR * 2);
    shapePath(ctx, b, false);
    ctx.clip('evenodd');
    for (const e of [...drops].reverse()) {
      ctx.save();
      setShadow(ctx, e, OFF);
      ctx.translate(-OFF / scaleOf(ctx), 0);
      shapePath(ctx, inflate(b, e.spread ?? 0));
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  const bg = blurOf(n, 'bg-blur');
  if (bg > 0) {
    // What's already drawn behind the layer, blurred, inside its shape.
    ctx.save();
    shapePath(ctx, b);
    ctx.clip();
    const s = scaleOf(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = `blur(${bg * s}px)`;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
  }
  if (hasFill) {
    ctx.save();
    ctx.globalAlpha *= n.fill!.opacity ?? 1;
    ctx.fillStyle = canvasPaint(ctx, n.fill!, b);
    shapePath(ctx, b);
    ctx.fill(n.type === 'vector' && n.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
    ctx.restore();
  }
  if (n.type === 'image') {
    const img = n.assetId ? o.images.get(n.assetId) : null;
    ctx.save();
    shapePath(ctx, b);
    ctx.clip();
    if (img) {
      const s = n.fit === 'fit' ? Math.min(b.w / img.naturalWidth, b.h / img.naturalHeight) : Math.max(b.w / img.naturalWidth, b.h / img.naturalHeight);
      const w = img.naturalWidth * s, h = img.naturalHeight * s;
      ctx.drawImage(img, b.x + (b.w - w) / 2, b.y + (b.h - h) / 2, w, h);
    } else {
      ctx.fillStyle = '#eeeeee';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }
    ctx.restore();
  }
  const inners = shadowsOf(n, 'inner');
  if (inners.length) {
    // A ring around the shape (its hole shrunk by the spread) casting its shadow inwards, kept inside the shape.
    ctx.save();
    shapePath(ctx, b);
    ctx.clip();
    for (const e of [...inners].reverse()) {
      ctx.save();
      setShadow(ctx, e, 0);
      ctx.beginPath();
      ctx.rect(b.x - FAR, b.y - FAR, b.w + FAR * 2, b.h + FAR * 2);
      shapePath(ctx, inflate(b, -(e.spread ?? 0)), false);
      ctx.fillStyle = e.color;
      ctx.fill('evenodd');
      ctx.restore();
    }
    ctx.restore();
  }
  if (b.children.length) {
    ctx.save();
    if (n.clip) { shapePath(ctx, b); ctx.clip(); }
    drawBoxes(ctx, b.children, o);
    ctx.restore();
  }
  if (n.type === 'vector' && n.stroke && n.stroke.width > 0) {
    // A vector's line is centred on its outline, as in SVG.
    shapePath(ctx, b);
    ctx.lineWidth = n.stroke.width;
    ctx.lineCap = n.strokeCap ?? 'butt';
    ctx.lineJoin = n.strokeJoin ?? 'miter';
    ctx.strokeStyle = n.stroke.color;
    ctx.stroke();
  } else if (n.stroke && n.stroke.width > 0) {
    // Strokes sit inside the layer's edge, as in CSS with box-sizing: border-box.
    const w = n.stroke.width;
    const inner: Box = { ...b, x: b.x + w / 2, y: b.y + w / 2, w: Math.max(0, b.w - w), h: Math.max(0, b.h - w), node: { ...n, radius: Math.max(0, (n.radius ?? 0) - w / 2) } };
    shapePath(ctx, inner);
    ctx.lineWidth = w;
    ctx.strokeStyle = n.stroke.color;
    ctx.stroke();
  }
  ctx.restore();
}

function setShadow(ctx: CanvasRenderingContext2D, s: { x: number; y: number; blur: number; color: string }, off: number) {
  const scale = scaleOf(ctx);
  ctx.shadowOffsetX = s.x * scale + off;
  ctx.shadowOffsetY = s.y * scale;
  // Canvas blur is twice CSS's sigma: shadowBlur = CSS blur radius.
  ctx.shadowBlur = s.blur * scale;
  ctx.shadowColor = s.color;
}

/** A PNG of one box (and what's inside it) at the given scale. */
export async function renderPng(box: Box, scale: number, images: ImageCache): Promise<Blob> {
  await images.ready([box]);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(box.w * scale));
  canvas.height = Math.max(1, Math.round(box.h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.translate(-box.x, -box.y);
  drawBoxes(ctx, [box], { images });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the PNG.'))), 'image/png'));
}

export const canvasMeasurer = (() => {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const cache = new Map<string, number>();
  return {
    width(text: string, font: string) {
      // Keyed on the fonts' revision too: once brand fonts arrive, text is measured again with them.
      const k = fontsRevision + '\u0000' + font + '\u0000' + text;
      let w = cache.get(k);
      if (w === undefined) {
        ctx.font = font;
        w = ctx.measureText(text).width;
        if (cache.size > 20000) cache.clear();
        cache.set(k, w);
      }
      return w;
    },
  };
})();
