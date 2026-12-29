// Draws laid-out boxes on a 2D canvas (the editor, thumbnails, PNG export and the present view all use this).
import { assetUrl } from '../api';
import type { Box } from './layout';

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
}

export function shapePath(ctx: CanvasRenderingContext2D, b: Box) {
  ctx.beginPath();
  if (b.node.type === 'ellipse') {
    ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, Math.max(0, b.w / 2), Math.max(0, b.h / 2), 0, 0, Math.PI * 2);
    return;
  }
  const r = Math.max(0, Math.min(b.node.radius ?? 0, b.w / 2, b.h / 2));
  if (r > 0) ctx.roundRect(b.x, b.y, b.w, b.h, r); else ctx.rect(b.x, b.y, b.w, b.h);
}

export function drawBoxes(ctx: CanvasRenderingContext2D, boxes: Box[], o: DrawOptions) {
  for (const b of boxes) drawBox(ctx, b, o);
}

function drawBox(ctx: CanvasRenderingContext2D, b: Box, o: DrawOptions) {
  const n = b.node;
  if (n.visible === false) return;
  ctx.save();
  ctx.globalAlpha *= n.opacity ?? 1;
  if (n.type === 'text') {
    if (o.hideTextOf !== b.id && b.lines) {
      if (n.shadow) setShadow(ctx, n.shadow);
      ctx.fillStyle = n.fill?.color ?? '#000000';
      ctx.globalAlpha *= n.fill?.opacity ?? 1;
      ctx.font = b.font!;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${n.letterSpacing ?? 0}px`;
      for (const l of b.lines) ctx.fillText(l.text, l.x, l.y + b.lineHeight! / 2);
    }
    ctx.restore();
    return;
  }
  const hasFill = !!n.fill;
  if (n.shadow && (hasFill || n.type === 'image')) {
    ctx.save();
    setShadow(ctx, n.shadow);
    shapePath(ctx, b);
    ctx.fillStyle = n.fill?.color ?? '#ffffff';
    ctx.fill();
    ctx.restore();
  }
  if (hasFill) {
    shapePath(ctx, b);
    ctx.save();
    ctx.globalAlpha *= n.fill!.opacity ?? 1;
    ctx.fillStyle = n.fill!.color;
    ctx.fill();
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
  if (b.children.length) {
    ctx.save();
    if (n.clip) { shapePath(ctx, b); ctx.clip(); }
    for (const c of b.children) drawBox(ctx, c, o);
    ctx.restore();
  }
  if (n.stroke && n.stroke.width > 0) {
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

function setShadow(ctx: CanvasRenderingContext2D, s: { x: number; y: number; blur: number; color: string }) {
  const m = ctx.getTransform();
  const scale = Math.hypot(m.a, m.b);
  ctx.shadowOffsetX = s.x * scale;
  ctx.shadowOffsetY = s.y * scale;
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
      const k = font + '\u0000' + text;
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
