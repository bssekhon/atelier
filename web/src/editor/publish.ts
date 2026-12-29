// Building and publishing from the approved version: the library (for Keystone and other MCP clients) and the approved
// version's picture for the file list. Approvers and admins do this, right after approving or from the editor.
import { api, DocJson } from '../api';
import { bounds } from './controller';
import { Layout } from '../doc/layout';
import { SHARED } from '../doc/model';
import { canvasMeasurer, drawBoxes, ImageCache, renderPng } from '../doc/render';
import { buildComponent, buildTokens, LibraryComponent, LibraryTokens, mergeVariants, siteView, variantOf } from '../doc/library';
import { DocStore } from '../doc/store';
import { loadBrandFonts } from '../doc/fonts';
import { breakpointsOf, cssDiff } from '../doc/responsive';

export function storeOf(doc: DocJson): DocStore {
  const s = new DocStore();
  s.load(doc.nodes, doc.version);
  return s;
}

export interface SiteLibrary { key: string; name: string; components: string[]; tokens: LibraryTokens }

/** Every component (with a preview picture uploaded), the shared tokens, and each site's components and tokens. */
export async function buildLibrary(fileId: string, store: DocStore, images: ImageCache) {
  const L = new Layout(store, canvasMeasurer);
  for (const p of store.pages()) L.page(p.id);
  // Components copied from a linked library are that library's to publish, not this file's.
  const comps = [...store.nodes.values()].filter((n) => n.type === 'component' && !store.pageOf(n.id)?.library);
  const known = new Set(store.sites().map((s) => s.siteKey));
  const out: (LibraryComponent & { site: string | null })[] = [];
  // Components marked with the same variant set (on the same site, or shared) publish as one component with variants.
  const sets = new Map<string, { site: string | null; set: string; parts: { name: string; def: LibraryComponent; x: number; y: number }[] }>();
  for (const c of comps) {
    const box = L.boxes.get(c.id);
    if (!box) continue;
    const page = store.pageOf(c.id);
    const def = buildComponent(store, box);
    // Per breakpoint, what changes (programs reading the library wrap each in @media (max-width: …)).
    const bps = breakpointsOf(store.get('root')).map((bp) => {
      const at = new Layout(store, canvasMeasurer, bp).layer(c.id);
      return at ? { id: bp.id, name: bp.name, maxWidth: bp.maxWidth, css: cssDiff(def.css, buildComponent(store, at).css) } : null;
    }).filter((x): x is NonNullable<typeof x> => !!x && !!x.css.trim());
    if (bps.length) def.breakpoints = bps;
    await images.ready([box]);
    const png = await renderPng(box, 2, images);
    try { def.previewAssetId = (await api.uploadImage(fileId, png, `${def.key}.png`)).id; } catch { /* a preview is nice to have */ }
    const site = page?.site && known.has(page.site) ? page.site : null;
    const v = variantOf(c);
    if (v) {
      const k = `${site ?? ''}\u0000${v.set.toLowerCase()}`;
      const entry = sets.get(k) ?? { site, set: v.set, parts: [] };
      entry.parts.push({ name: v.name, def, x: box.x, y: box.y });
      sets.set(k, entry);
    } else out.push({ ...def, site });
  }
  // The first variant (top left on the canvas) is the default.
  for (const { site, set, parts } of sets.values()) out.push({ ...mergeVariants(set, parts.sort((a, b) => a.y - b.y || a.x - b.x)), site });
  const collections = store.collections().filter((c) => !c.library);
  const sites: SiteLibrary[] = store.sites().filter((s) => s.siteKey && s.siteKey !== SHARED).map((s) => {
    const view = siteView(store, s);
    return { key: s.siteKey!, name: s.name ?? s.siteKey!, components: out.filter((c) => c.site === s.siteKey).map((c) => c.id), tokens: buildTokens(view, collections.map((c) => view.get(c.id)!)) };
  });
  return { format: 3, components: out, tokens: buildTokens(store, collections), sites };
}

/** Publishes the approved version's library. Returns what the server says (version numbers). */
export async function publishApproved(fileId: string) {
  await loadBrandFonts();   // text is measured with the brand fonts, as on the canvas
  const doc = await api.document(fileId, 'approved');
  const approved = await api.approved(fileId);
  const store = storeOf(doc);
  const images = new ImageCache(() => {});
  const body = await buildLibrary(fileId, store, images);
  const r = await api.publishLibrary(fileId, { ...body, approvedVersion: approved.number });
  return { ...r, components: body.components.length, sites: body.sites.length, collections: body.tokens.collections.length };
}

/** A 480×300 picture of a document's first page. */
export async function thumbnail(store: DocStore, images: ImageCache): Promise<Blob | null> {
  const page = store.pages()[0];
  if (!page) return null;
  const L = new Layout(store, canvasMeasurer);
  const top = L.page(page.id).filter((b) => b.node.visible !== false);
  const b = bounds(top);
  const canvas = document.createElement('canvas');
  canvas.width = 480; canvas.height = 300;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f0f0f0';
  ctx.fillRect(0, 0, 480, 300);
  if (b) {
    await images.ready(top);
    const s = Math.min(440 / b.w, 260 / b.h, 2);
    ctx.translate(240 - (b.x + b.w / 2) * s, 150 - (b.y + b.h / 2) * s);
    ctx.scale(s, s);
    drawBoxes(ctx, top, { images });
  }
  return new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
}

/** Saves the approved version's picture (what viewers see in the file list). */
export async function saveApprovedThumbnail(fileId: string) {
  const store = storeOf(await api.document(fileId, 'approved'));
  const png = await thumbnail(store, new ImageCache(() => {}));
  if (png) await api.setThumbnail(fileId, png, true);
}
