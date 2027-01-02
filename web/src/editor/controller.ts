import { breakpointsOf } from '../doc/responsive';
import { fontsRevision, loadBrandFonts, onFontsChanged } from '../doc/fonts';
// The editor's state and every editing action. React panels read from it; the canvas draws from it.
import { api, canApprove, canEdit, canWorkOn, CommentPlace, CommentThread, DraftStatus, LinkedLibrary, partLabel, Site, User } from '../api';
import { between } from '../doc/fractional';
import { Box, Layout, hasLayout, walk } from '../doc/layout';
import { CONTAINERS, DNode, NodeType, Op, ROOT, newId, partOf, SHARED } from '../doc/model';
import { canvasMeasurer, ImageCache } from '../doc/render';
import { CheckIssue, runChecks } from '../doc/checks';
import { endPathEdit, PathEdit, penFinish, PenState } from './vectors';
import { publishApproved, saveApprovedThumbnail, thumbnail } from './publish';
import { DocStore } from '../doc/store';
import { Sync } from '../doc/sync';

export type Tool = 'select' | 'frame' | 'rect' | 'ellipse' | 'pen' | 'text' | 'hand' | 'comment';
export type Tab = 'design' | 'prototype' | 'code' | 'checks' | 'comments';
export interface Camera { x: number; y: number; zoom: number }
export interface Rect { x: number; y: number; w: number; h: number }

interface Clip { atelier: 1; roots: string[]; nodes: DNode[]; boxes: Record<string, Rect> }

/** How long a motion preview runs: appear, then hover and press. */
export const PREVIEW_MS = 3200;

export class EditorCtl {
  store = new DocStore();
  sync: Sync;
  images: ImageCache;
  pageId = '';
  selection: string[] = [];
  tool: Tool = 'select';
  camera: Camera = { x: -80, y: -80, zoom: 1 };
  /** Drawing with the pen (points so far), and editing a vector's points. */
  pen: PenState | null = null;
  pathEdit: PathEdit | null = null;
  hover: string | null = null;
  editingText: string | null = null;
  /** Layers whose motion is being previewed on the canvas, and since when. */
  motionPreview: { ids: Set<string>; t0: number } | null = null;
  tab: Tab = 'design';
  toasts: { id: number; text: string }[] = [];
  loaded = false;
  canEdit: boolean;
  canApprove: boolean;
  /** True when showing the approved version read-only (viewers always; others with ?version=approved). */
  approvedView: boolean;
  /** A particular approved version from the history (?n=3), else null for the latest. */
  versionNumber: number | null = null;
  /** The workspace's sites (names for site keys). */
  sites: Site[] = [];
  /** What the draft changes against the approved version, and the open reviews. */
  draft: DraftStatus | null = null;
  private draftTimer = 0;
  /** The canvas's size in CSS pixels (for fitting and centering). */
  viewport = { w: 800, h: 600 };
  redraw: () => void = () => {};
  private listeners = new Set<() => void>();
  private layoutKey = '';
  private layoutCache: { L: Layout; top: Box[] } | null = null;
  clipboard: Clip | null = null;
  private thumbTimer = 0;
  private lastThumb = 0;
  private dirtySinceThumb = false;
  uiRevision = 0;

  constructor(public fileId: string, public me: User) {
    this.approvedView = !canEdit(me) || new URLSearchParams(location.search).get('version') === 'approved';
    this.canEdit = canEdit(me) && !this.approvedView;
    this.canApprove = canApprove(me);
    this.images = new ImageCache(() => this.redraw());
    this.store.onError = (m) => this.toast(m);
    this.store.mayChange = (part) => canWorkOn(me, part);
    this.store.refusal = (part) => `You can't change ${part === SHARED ? 'the shared design system' : `the ${this.partName(part)} site`}. Ask an admin for access.`;
    void api.sites().then((s) => { this.sites = s; this.emit(); }, () => {});
    this.offFonts = onFontsChanged(() => { this.emit(); this.redraw(); });
    void loadBrandFonts();
    const n = new URLSearchParams(location.search).get('n');
    this.versionNumber = n && /^\d+$/.test(n) ? +n : null;
    if (this.versionNumber !== null) { this.approvedView = true; this.canEdit = false; }
    this.sync = new Sync(fileId, this.store, this.approvedView ? `version=approved${this.versionNumber !== null ? `&n=${this.versionNumber}` : ''}` : undefined);
    this.sync.onChange = () => { this.emit(); this.redraw(); };
    this.sync.onSignal = (what) => { if (what === 'comments') void this.loadComments(); };
    void this.loadComments();
    // Read-only views aren't in the live room, so they look for new comments now and then.
    this.commentPoll = window.setInterval(() => { if (document.visibilityState === 'visible') void this.loadComments(); }, this.approvedView ? 15000 : 60000);
    this.sync.onInit = () => {
      const first = !this.loaded;
      this.loaded = true;
      if (first) { void this.loadLibrary(); void this.loadDraft(); void this.loadComments(); void this.loadLinked(); }
      if (!this.store.get(this.pageId)) this.pageId = this.store.pages()[0]?.id ?? '';
      if (first) {
        const want = new URLSearchParams(location.search).get('node');
        if (want && this.store.get(want)) this.reveal(want); else this.fit();
      }
      this.emit();
    };
    this.store.subscribe(() => {
      if (this.store.outbox.length) { this.dirtySinceThumb = true; this.scheduleThumbnail(); this.scheduleDraft(); }
      if (!this.store.get(this.pageId) && this.loaded) this.pageId = this.store.pages()[0]?.id ?? '';
      const L = this.layout().L;
      const valid = this.selection.filter((id) => L.boxes.has(id));
      if (valid.length !== this.selection.length) this.selection = valid;
      if (this.editingText && !L.boxes.has(this.editingText)) this.editingText = null;
      this.emit();
      this.redraw();
    });
  }

  // ------------------------------------------------------------------ breakpoints
  get breakpoints() { return breakpointsOf(this.store.base('root')); }
  setBreakpoint(id: string | null) {
    this.store.setBreakpoint(this.breakpoints.find((b) => b.id === id) ?? null);
    this.emit(); this.redraw();
  }

  // ------------------------------------------------------------------ linked libraries (other files' components)
  linked: LinkedLibrary[] = [];
  linking: string | null = null;
  async loadLinked() {
    if (this.approvedView) return;
    try { this.linked = await api.libraries(this.fileId); this.emit(); } catch { /* the banner is nice to have */ }
  }
  /** Links a library, or updates it to its latest approved version. */
  async linkLibrary(sourceId: string) {
    this.linking = sourceId; this.emit();
    try {
      await this.saved();
      const r = await api.linkLibrary(this.fileId, sourceId);
      this.toast(`${r.name} version ${r.version}: ${r.components} component${r.components === 1 ? '' : 's'} (${r.created} new, ${r.updated} changed, ${r.removed} removed).`);
      for (const w of r.warnings.slice(0, 3)) this.toast(w);
      await this.loadLinked();
      void this.loadDraft();
    } catch (e) { this.toast((e as Error).message); }
    finally { this.linking = null; this.emit(); }
  }
  async unlinkLibrary(sourceId: string) {
    try { await this.saved(); await api.unlinkLibrary(this.fileId, sourceId); await this.loadLinked(); void this.loadDraft(); this.toast('The library was taken out of this file.'); }
    catch (e) { this.toast((e as Error).message); }
  }
  librariesOpen = false;
  openLibraries() { this.librariesOpen = true; this.emit(); }
  get libraryUpdates() { return this.linked.filter((l) => l.latest != null && l.latest > l.version); }

  // ------------------------------------------------------------------ canvas comments
  comments: CommentThread[] = [];
  showResolved = false;
  /** The thread whose popover is open. */
  openThread: string | null = null;
  /** A new comment being written: where it will be pinned. */
  draftComment: CommentPlace | null = null;
  private commentPoll = 0;

  async loadComments() {
    try { this.comments = await api.comments(this.fileId); this.emit(); } catch { /* keep what we have */ }
    const want = new URLSearchParams(location.search).get('comment');
    if (want && !this.commentRevealed && this.loaded) { this.commentRevealed = true; this.revealComment(want); }
  }
  private commentRevealed = false;
  /** Where a pin is on the page: its layer's top left plus its offset (the layer may have moved), else the page point. */
  commentPoint(t: { nodeId: string | null; x: number; y: number; pageX?: number; pageY?: number }) {
    const b = t.nodeId ? this.box(t.nodeId) : undefined;
    if (b) return { x: b.x + t.x, y: b.y + t.y };
    // Its layer isn't here (the approved version may not have it yet): where it was pinned on the page.
    return t.nodeId && t.pageX !== undefined && t.pageY !== undefined ? { x: t.pageX, y: t.pageY } : { x: t.x, y: t.y };
  }
  /** Where a click on the page pins a comment: to the topmost frame under it (so the pin moves with the frame), else the page. */
  commentPlaceAt(x: number, y: number): CommentPlace {
    const top = [...this.layout().top].reverse().find((b) => b.node.visible !== false && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h);
    return top ? { pageId: this.pageId, nodeId: top.id, x: x - top.x, y: y - top.y, pageX: x, pageY: y } : { pageId: this.pageId, nodeId: null, x, y, pageX: x, pageY: y };
  }
  revealComment(id: string) {
    const t = this.comments.find((c) => c.id === id);
    if (!t) { this.toast("That comment isn't here any more."); return; }
    if (t.resolved) this.showResolved = true;
    if (this.store.get(t.pageId) && t.pageId !== this.pageId) this.setPage(t.pageId);
    const p = this.commentPoint(t);
    this.setCamera({ ...this.camera, x: p.x - this.viewport.w / 2 / this.camera.zoom, y: p.y - this.viewport.h / 2 / this.camera.zoom });
    this.openThread = id;
    this.draftComment = null;
    this.emit();
  }
  async runComment<T>(f: () => Promise<T>): Promise<T | undefined> {
    try { const r = await f(); await this.loadComments(); return r; } catch (e) { this.toast((e as Error).message); return undefined; }
  }

  private offFonts: () => void = () => {};
  dispose() {
    window.clearInterval(this.commentPoll);
    this.offFonts();
    window.clearTimeout(this.thumbTimer);
    window.clearTimeout(this.draftTimer);
    if (this.dirtySinceThumb) void this.saveThumbnail();
    this.sync.close();
  }

  subscribe(l: () => void) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  emit() { this.uiRevision++; for (const l of this.listeners) l(); }

  toast(text: string) {
    const id = Date.now() + Math.random();
    this.toasts = [...this.toasts, { id, text }];
    this.emit();
    window.setTimeout(() => { this.toasts = this.toasts.filter((t) => t.id !== id); this.emit(); }, 4000);
  }

  // ------------------------------------------------------------------ layout and lookups
  layout() {
    const key = `${this.store.revision}|${this.pageId}|${fontsRevision}`;
    if (key !== this.layoutKey || !this.layoutCache) {
      const L = new Layout(this.store, canvasMeasurer, this.store.breakpoint);
      const top = L.page(this.pageId);
      this.layoutCache = { L, top };
      this.layoutKey = key;
    }
    return this.layoutCache;
  }
  box(id: string | null | undefined) { return id ? this.layout().L.boxes.get(id) : undefined; }

  // ------------------------------------------------------------------ design checks
  private checksCache: { key: string; issues: CheckIssue[] } | null = null;
  /** The design checks on the base design (computed again after changes, when asked). */
  checks(): CheckIssue[] {
    const key = `${this.store.revision}|${fontsRevision}`;
    if (this.checksCache?.key !== key) {
      const s = this.store;
      const doc = { get: (id: string | undefined) => s.base(id), children: (id: string) => s.children(id).map((n) => s.base(n.id) ?? n), base: (id: string | undefined) => s.base(id) };
      this.checksCache = { key, issues: runChecks(doc, canvasMeasurer) };
    }
    return this.checksCache.issues;
  }
  /** The last checks computed, without computing (for the tab's count). */
  get checkCount() { return this.checksCache?.issues.length ?? null; }
  /** Binds layers to the variables their checks suggest, in one undoable change. */
  fixChecks(issues: CheckIssue[]) {
    const vars = new Map<string, Record<string, string>>();
    for (const i of issues) {
      if (!i.fix || !i.nodeId) continue;
      const n = this.store.base(i.nodeId);
      if (!n || !this.mayChange(partOf((id) => this.store.get(id), n.id))) continue;
      const v = vars.get(n.id) ?? { ...(n.vars ?? {}) };
      v[i.fix.prop] = i.fix.varId;
      vars.set(n.id, v);
    }
    if (!vars.size) return 0;
    const ops: Op[] = [...vars].map(([id, v]) => ({ op: 'set', id, props: { vars: v } }));
    for (let k = 0; k < ops.length; k += 1000) if (!this.change(ops.slice(k, k + 1000))) return 0;
    return vars.size;
  }
  /** Goes to a check's layer: its page, selected, in view. */
  showIssue(i: CheckIssue) {
    if (i.pageId !== this.pageId && this.store.get(i.pageId)) { this.pageId = i.pageId; this.sync.presence({ page: i.pageId }); }
    this.layoutKey = '';
    this.select([i.id]);
    const b = this.box(i.id);
    if (b) this.zoomToRect(b, 2);
  }
  /** The document node behind a box (for a layer inside an instance: the component's layer). */
  rawOf(id: string): DNode | undefined {
    if (!id.includes('/')) return this.store.get(id);
    return this.store.get(id.split('/').pop());
  }
  isReal(id: string) { return !id.includes('/'); }
  selectedBoxes() { return this.selection.map((id) => this.box(id)).filter((b): b is Box => !!b); }

  // ------------------------------------------------------------------ selection and view
  select(ids: string[]) {
    if (this.pathEdit && !(ids.length === 1 && ids[0] === this.pathEdit.id)) endPathEdit(this);
    this.selection = ids;
    this.editingText = null;
    this.sync.presence({ selection: ids.filter((i) => this.isReal(i)) });
    this.emit();
    this.redraw();
  }
  setTool(t: Tool) {
    if (t !== 'pen' && this.pen) penFinish(this);
    if (t !== 'select') endPathEdit(this);
    this.tool = t; this.emit(); this.redraw();
  }
  setTab(t: Tab) { this.tab = t; this.emit(); this.redraw(); }
  setPage(id: string) {
    if (!this.store.get(id) || id === this.pageId) return;
    this.pen = null;
    endPathEdit(this);
    this.pageId = id;
    this.selection = [];
    this.editingText = null;
    this.sync.presence({ page: id, selection: [] });
    this.fit();
    this.emit();
  }
  setCamera(c: Camera) {
    this.camera = { ...c, zoom: Math.min(64, Math.max(0.02, c.zoom)) };
    this.emit();
    this.redraw();
  }
  toWorld(sx: number, sy: number) { return { x: sx / this.camera.zoom + this.camera.x, y: sy / this.camera.zoom + this.camera.y }; }
  toScreen(wx: number, wy: number) { return { x: (wx - this.camera.x) * this.camera.zoom, y: (wy - this.camera.y) * this.camera.zoom }; }
  zoomAt(sx: number, sy: number, zoom: number) {
    const w = this.toWorld(sx, sy);
    const z = Math.min(64, Math.max(0.02, zoom));
    this.setCamera({ zoom: z, x: w.x - sx / z, y: w.y - sy / z });
  }
  zoomToRect(r: Rect | null, maxZoom = 1) {
    if (!r) { this.setCamera({ x: -this.viewport.w / 2, y: -this.viewport.h / 2, zoom: 1 }); return; }
    const pad = 60;
    const z = Math.min(maxZoom, (this.viewport.w - pad * 2) / Math.max(1, r.w), (this.viewport.h - pad * 2) / Math.max(1, r.h));
    this.setCamera({ zoom: z, x: r.x + r.w / 2 - this.viewport.w / 2 / z, y: r.y + r.h / 2 - this.viewport.h / 2 / z });
  }
  fit() { this.zoomToRect(bounds(this.layout().top.filter((b) => b.node.visible !== false))); }
  zoomToSelection() { const b = bounds(this.selectedBoxes()); if (b) this.zoomToRect(b, 8); }
  /** Shows a layer wherever it is (switching page if need be) and selects it. */
  reveal(id: string) {
    const page = this.store.pageOf(id);
    if (page && page.id !== this.pageId) { this.pageId = page.id; this.sync.presence({ page: page.id }); }
    this.layoutKey = '';
    this.select([id]);
    const b = this.box(id);
    if (b) this.zoomToRect(b, 1);
  }

  // ------------------------------------------------------------------ hit testing
  /** The deepest visible box at a point (in drawing order, topmost first). */
  deepestAt(x: number, y: number, skip?: (b: Box) => boolean): Box | null {
    const hit = (b: Box): Box | null => {
      if (b.node.visible === false || skip?.(b)) return null;
      const inside = x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
      if (b.node.clip && !inside) return null;
      for (let i = b.children.length - 1; i >= 0; i--) { const h = hit(b.children[i]); if (h) return h; }
      return inside ? b : null;
    };
    const top = this.layout().top;
    for (let i = top.length - 1; i >= 0; i--) { const h = hit(top[i]); if (h) return h; }
    return null;
  }

  /**
   * What a click selects: a top-level frame's direct layers, or one level below the current selection's
   * level; layers inside an instance only once you've gone into it; locked layers never. `deep` (Ctrl/⌘) picks the
   * deepest layer.
   */
  pickAt(x: number, y: number, deep: boolean): Box | null {
    const b = this.deepestAt(x, y, (c) => c.node.locked === true);
    if (!b) return null;
    if (deep) return b;
    const chain: Box[] = [];
    for (let c: Box | null = b; c; c = c.parent) chain.unshift(c);
    let pick: Box | undefined;
    for (const s of this.selection) {
      const sb = this.box(s);
      if (!sb) continue;
      const i = sb.parent ? chain.indexOf(sb.parent) : -1;
      if (i >= 0 && chain[i + 1]) { pick = chain[i + 1]; break; }
    }
    if (!pick) pick = chain.length > 1 && isFrameLike(chain[0].node) ? chain[1] : chain[0];
    // Inside an instance: the instance, unless the selection is already inside it.
    if (!pick.real && pick.instance) {
      const inside = this.selection.some((s) => s.startsWith(pick!.instance + '/') || s === pick!.instance);
      if (!inside) return this.box(pick.instance) ?? pick;
    }
    return pick;
  }

  /** Where new layers go when drawn at a point: the deepest frame or component there, or the page. */
  containerAt(x: number, y: number, exclude: Set<string> = new Set()): Box | null {
    let b = this.deepestAt(x, y, (c) => exclude.has(c.id) || !c.real);
    while (b && !(CONTAINERS.has(b.node.type) && b.real)) b = b.parent;
    return b;
  }

  // ------------------------------------------------------------------ editing helpers
  private guard() { if (!this.canEdit) { this.toast("You can view this file but not change it."); return false; } return true; }

  /** Key for a new last child. */
  endKey(parentId: string) { const kids = this.store.children(parentId); return between(kids[kids.length - 1]?.key ?? null, null); }
  keyAfter(id: string) {
    const n = this.store.get(id)!;
    const kids = this.store.children(n.parent!);
    const i = kids.findIndex((k) => k.id === id);
    return between(n.key!, kids[i + 1]?.key ?? null);
  }
  /** Key to put a layer at index i among parent's children (not counting `moving`). */
  keyAt(parentId: string, index: number, moving: Set<string> = new Set()) {
    const kids = this.store.children(parentId).filter((k) => !moving.has(k.id));
    return between(kids[index - 1]?.key ?? null, kids[index]?.key ?? null);
  }
  parentBoxOf(id: string): Box | null { return this.box(id)?.parent ?? null; }
  parentOrigin(parentId: string) {
    const p = this.store.get(parentId);
    if (!p || p.type === 'page') return { x: 0, y: 0 };
    const b = this.box(parentId);
    return b ? { x: b.x, y: b.y } : { x: 0, y: 0 };
  }

  /** Sets properties; for layers inside instances they're stored as the instance's overrides. */
  /** Plays the layers' motion on the canvas: the appear effect, then a hover and a press. */
  previewMotion(ids: string[]) {
    this.motionPreview = { ids: new Set(ids), t0: performance.now() };
    const tick = () => {
      if (!this.motionPreview) return;
      this.redraw();
      if (performance.now() - this.motionPreview.t0 < PREVIEW_MS) requestAnimationFrame(tick);
      else { this.motionPreview = null; this.redraw(); }
    };
    requestAnimationFrame(tick);
  }

  setProps(ids: string[], props: Record<string, unknown>, undoable = true) {
    if (!this.guard()) return;
    const ops: Op[] = [];
    const overrides = new Map<string, Record<string, Record<string, unknown>>>();
    for (const id of ids) {
      if (this.isReal(id)) { ops.push({ op: 'set', id, props }); continue; }
      const [inst, ...rest] = id.split('/');
      const path = rest.join('/');
      const node = this.store.get(inst);
      if (!node) continue;
      const o = overrides.get(inst) ?? { ...(node.overrides ?? {}) };
      const merged = { ...(o[path] ?? {}) };
      for (const [k, v] of Object.entries(props)) { if (v === null || v === undefined) delete merged[k]; else merged[k] = v; }
      if (Object.keys(merged).length) o[path] = merged; else delete o[path];
      overrides.set(inst, o);
    }
    for (const [inst, o] of overrides) ops.push({ op: 'set', id: inst, props: { overrides: Object.keys(o).length ? o : null } });
    this.store.change(ops, undoable);
  }

  change(ops: Op[]) { if (this.guard()) return this.store.change(ops); return false; }

  nameFor(type: NodeType) {
    const label: Record<string, string> = { frame: 'Frame', rect: 'Rectangle', ellipse: 'Ellipse', vector: 'Vector', text: 'Text', image: 'Image', component: 'Component', instance: 'Instance' };
    const base = label[type] ?? type;
    let max = 0;
    for (const n of this.store.nodes.values()) { const m = new RegExp(`^${base} (\\d+)$`).exec(n.name ?? ''); if (m) max = Math.max(max, +m[1]); }
    return `${base} ${max + 1}`;
  }

  /** Adds a layer and returns its ID. x, y are on the page. */
  createLayer(type: NodeType, parentId: string, x: number, y: number, w: number, h: number, extra: Partial<DNode> = {}): string | null {
    if (!this.guard()) return null;
    const o = this.parentOrigin(parentId);
    const defaults: Partial<DNode> =
      type === 'frame' ? { fill: { color: '#ffffff' }, clip: true }
      : type === 'rect' || type === 'ellipse' ? { fill: { color: '#d9d9d9' } }
      : type === 'text' ? { fill: { color: '#000000' }, fontSize: 16, text: '', textSize: 'auto-width' }
      : {};
    const id = newId();
    const node: DNode = { id, type, parent: parentId, key: this.endKey(parentId), name: this.nameFor(type), x: Math.round(x - o.x), y: Math.round(y - o.y), w: Math.round(w), h: Math.round(h), ...defaults, ...extra };
    return this.store.change([{ op: 'create', node }]) ? id : null;
  }

  // ------------------------------------------------------------------ actions on the selection
  realSelection() { return this.selection.filter((id) => this.isReal(id) && this.store.get(id)); }
  /** Selected layers without those inside other selected layers. */
  topSelection() {
    const sel = new Set(this.realSelection());
    return [...sel].filter((id) => !this.store.ancestors(id).some((a) => sel.has(a.id)));
  }

  deleteSelection() {
    if (!this.guard()) return;
    const virtual = this.selection.filter((id) => !this.isReal(id));
    if (virtual.length) this.setProps(virtual, { visible: false });
    const ids = this.topSelection();
    if (!ids.length) return;
    const comps = ids.flatMap((id) => [this.store.get(id)!, ...[...walkNodes(this.store, id)]]).filter((n) => n.type === 'component');
    const users = [...this.store.nodes.values()].filter((n) => n.type === 'instance' && comps.some((c) => c.id === n.componentId) && !ids.some((i) => i === n.id || this.store.isAncestor(i, n.id)));
    if (users.length && !confirm(`${users.length} instance${users.length > 1 ? 's use' : ' uses'} this component. Delete it anyway? They'll show nothing until you undo.`)) return;
    if (this.store.change(ids.map((id) => ({ op: 'delete', id }) as Op))) this.select([]);
  }

  /** Copies of layers (with new IDs) and the ops to create them under `parentId` starting after `afterKey`. */
  private cloneOps(roots: string[], parentId: string, place: (old: DNode) => Partial<DNode>, keys: string[], source: Map<string, DNode> = this.store.nodes) {
    const ops: Op[] = [];
    const newIds: string[] = [];
    const idMap = new Map<string, string>();
    const all: DNode[] = [];
    const children = (id: string) => [...source.values()].filter((n) => n.parent === id).sort((a, b) => (a.key! < b.key! ? -1 : a.key! > b.key! ? 1 : 0));
    const collect = (id: string) => { const n = source.get(id); if (!n) return; all.push(n); idMap.set(id, newId()); for (const c of children(id)) collect(c.id); };
    roots.forEach(collect);
    roots.forEach((r, i) => {
      const emit = (n: DNode, parent: string, key: string, top: boolean) => {
        const copy: DNode = { ...n, id: idMap.get(n.id)!, parent, key, ...(top ? place(n) : {}) };
        if (copy.componentId && idMap.has(copy.componentId)) copy.componentId = idMap.get(copy.componentId);
        if (copy.onClick?.to && idMap.has(copy.onClick.to)) copy.onClick = { ...copy.onClick, to: idMap.get(copy.onClick.to)! };
        ops.push({ op: 'create', node: copy });
        for (const c of children(n.id)) emit(c, copy.id, c.key!, false);
      };
      emit(source.get(r)!, parentId, keys[i], true);
      newIds.push(idMap.get(r)!);
    });
    // Components first, so instances of a copied component find it.
    ops.sort((a, b) => Number(a.op === 'create' && a.node.type === 'instance') - Number(b.op === 'create' && b.node.type === 'instance'));
    return { ops: orderParentsFirst(ops), newIds };
  }

  /** Copies of the given layers right after each original, in the same place (Alt-drag moves these). */
  cloneInPlace(ids: string[]): string[] {
    const all: Op[] = [];
    const created: string[] = [];
    for (const id of ids) {
      const { ops, newIds } = this.cloneOps([id], this.store.get(id)!.parent!, () => ({}), [this.keyAfter(id)]);
      all.push(...ops);
      created.push(...newIds);
    }
    return this.store.change(all) ? created : [];
  }

  duplicate() {
    if (!this.guard()) return;
    const ids = this.topSelection();
    if (!ids.length) return;
    const all: Op[] = [];
    const created: string[] = [];
    for (const id of ids) {
      const n = this.store.get(id)!;
      const parent = this.store.get(n.parent)!;
      const inLayout = hasLayout(parent);
      const top = parent.type === 'page';
      const { ops, newIds } = this.cloneOps([id], n.parent!, (old) => (inLayout ? {} : top ? { x: (old.x ?? 0) + (old.w ?? 0) + 40, name: old.name } : { x: (old.x ?? 0) + 10, y: (old.y ?? 0) + 10 }), [this.keyAfter(id)]);
      all.push(...ops);
      created.push(...newIds);
    }
    if (this.store.change(all)) this.select(created);
  }

  copy(cut = false) {
    const ids = this.topSelection();
    if (!ids.length) return;
    const nodes: DNode[] = [];
    const boxes: Record<string, Rect> = {};
    for (const id of ids) { nodes.push(this.store.get(id)!, ...walkNodes(this.store, id)); const b = this.box(id); if (b) boxes[id] = { x: b.x, y: b.y, w: b.w, h: b.h }; }
    this.clipboard = { atelier: 1, roots: ids, nodes, boxes };
    try { void navigator.clipboard?.writeText(JSON.stringify(this.clipboard)); } catch { /* the in-app copy still works */ }
    if (cut) this.deleteSelection();
  }

  async paste(text?: string) {
    if (!this.guard()) return;
    let clip = this.clipboard;
    if (text) { try { const j = JSON.parse(text); if (j?.atelier === 1) clip = j; } catch { /* plain text */ } }
    if (!clip) {
      if (text?.trim()) { this.pasteText(text); }
      return;
    }
    const source = new Map(clip.nodes.map((n) => [n.id, n]));
    // Into the selected frame if one is selected, else beside the selection, else the page.
    const sel = this.realSelection().map((id) => this.store.get(id)!);
    let parentId = this.pageId;
    if (sel.length === 1 && CONTAINERS.has(sel[0].type) && !clip.roots.includes(sel[0].id)) parentId = sel[0].id;
    else if (sel.length) parentId = sel[0].parent!;
    const origin = this.parentOrigin(parentId);
    const pb = this.box(parentId);
    const keys: string[] = [];
    let k = this.store.children(parentId).at(-1)?.key ?? null;
    for (let i = 0; i < clip.roots.length; i++) { k = between(k, null); keys.push(k); }
    const center = this.toWorld(this.viewport.w / 2, this.viewport.h / 2);
    const rb = bounds(Object.values(clip.boxes));
    const pageCenter = parentId === this.pageId && rb && !(rb.x < center.x + this.viewport.w / this.camera.zoom / 2 && rb.x + rb.w > center.x - this.viewport.w / this.camera.zoom / 2);
    const { ops, newIds } = this.cloneOps(clip.roots, parentId, (old) => {
      const b = clip!.boxes[old.id];
      if (!b) return {};
      let x = b.x, y = b.y;
      if (pageCenter && rb) { x += center.x - (rb.x + rb.w / 2); y += center.y - (rb.y + rb.h / 2); }
      else if (pb && !(x >= pb.x && y >= pb.y && x < pb.x + pb.w && y < pb.y + pb.h)) { x = pb.x + 10; y = pb.y + 10; }
      return { x: Math.round(x - origin.x), y: Math.round(y - origin.y) };
    }, keys, source);
    // Instances of components that aren't in this file (pasted from another file) can't be made.
    const usable = ops.filter((op) => op.op !== 'create' || op.node.type !== 'instance' || this.store.get(op.node.componentId)?.type === 'component' || ops.some((o) => o.op === 'create' && o.node.id === op.node.componentId));
    if (usable.length < ops.length) this.toast("Instances of components from another file weren't pasted.");
    const ok = this.store.change(usable.filter((op) => op.op !== 'create' || op.node.parent === parentId || usable.some((o) => o.op === 'create' && o.node.id === op.node.parent)));
    if (ok) this.select(newIds.filter((id) => this.store.get(id)));
  }

  pasteText(text: string) {
    const c = this.toWorld(this.viewport.w / 2, this.viewport.h / 2);
    const parent = this.containerAt(c.x, c.y)?.id ?? this.pageId;
    const id = this.createLayer('text', parent, c.x, c.y, 100, 20, { text: text.slice(0, 20000) });
    if (id) this.select([id]);
  }

  async addImage(file: File, at?: { x: number; y: number }) {
    if (!this.guard()) return;
    try {
      const a = await api.uploadImage(this.fileId, file, file.name);
      const p = at ?? this.toWorld(this.viewport.w / 2, this.viewport.h / 2);
      const scale = Math.min(1, 800 / Math.max(a.width || 400, a.height || 300));
      const w = Math.round((a.width || 400) * scale), h = Math.round((a.height || 300) * scale);
      const parent = this.containerAt(p.x, p.y)?.id ?? this.pageId;
      const id = this.createLayer('image', parent, p.x - w / 2, p.y - h / 2, w, h, { assetId: a.id, name: file.name.replace(/\.[^.]+$/, '') || this.nameFor('image') });
      if (id) this.select([id]);
    } catch (e) { this.toast((e as Error).message); }
  }

  /** Wraps the selected layers (which share a parent) in a new frame or component. */
  wrap(type: 'frame' | 'component', extra: Partial<DNode> = {}): string | null {
    if (!this.guard()) return null;
    const ids = this.topSelection();
    if (!ids.length) return null;
    const parentId = this.store.get(ids[0])!.parent!;
    if (!ids.every((id) => this.store.get(id)!.parent === parentId)) { this.toast('Pick layers in the same frame.'); return null; }
    const boxes = ids.map((id) => this.box(id)!).filter(Boolean);
    const b = bounds(boxes)!;
    const o = this.parentOrigin(parentId);
    const first = ids.map((id) => this.store.get(id)!).sort((a, c) => (a.key! < c.key! ? -1 : 1));
    const frameId = newId();
    const ops: Op[] = [{ op: 'create', node: { id: frameId, type, parent: parentId, key: this.keyAfter(first[first.length - 1].id), name: this.nameFor(type), x: Math.round(b.x - o.x), y: Math.round(b.y - o.y), w: Math.round(b.w), h: Math.round(b.h), ...extra } }];
    let key: string | null = null;
    for (const n of first) {
      key = between(key, null);
      const bx = this.box(n.id)!;
      ops.push({ op: 'move', id: n.id, parent: frameId, key });
      ops.push({ op: 'set', id: n.id, props: { x: Math.round(bx.x - b.x), y: Math.round(bx.y - b.y) } });
    }
    if (!this.store.change(ops)) return null;
    this.select([frameId]);
    return frameId;
  }

  /** Shift+A: turns on auto layout for the selected frame, or wraps the selection in an auto layout frame. */
  autoLayout() {
    if (!this.guard()) return;
    const ids = this.topSelection();
    if (!ids.length) return;
    const n = this.store.get(ids[0])!;
    if (ids.length === 1 && (n.type === 'frame' || n.type === 'component') && !hasLayout(n)) {
      const kids = this.store.children(n.id).map((k) => this.box(k.id)!).filter(Boolean);
      const fb = this.box(n.id)!;
      const kb = bounds(kids);
      const spreadX = kb ? kb.w - Math.max(...kids.map((k) => k.w)) : 0, spreadY = kb ? kb.h - Math.max(...kids.map((k) => k.h)) : 0;
      const row = spreadX > spreadY;
      const sorted = [...kids].sort((a, b) => (row ? a.x - b.x : a.y - b.y));
      let gap = 10;
      if (sorted.length > 1) {
        const gaps = sorted.slice(1).map((k, i) => (row ? k.x - (sorted[i].x + sorted[i].w) : k.y - (sorted[i].y + sorted[i].h)));
        gap = Math.max(0, Math.round(gaps.reduce((a, g) => a + g, 0) / gaps.length));
      }
      const ops: Op[] = [{ op: 'set', id: n.id, props: {
        layout: row ? 'row' : 'column', gap,
        padL: kb ? Math.max(0, Math.round(kb.x - fb.x)) : 10, padT: kb ? Math.max(0, Math.round(kb.y - fb.y)) : 10,
        // Right and bottom padding match left and top, so the frame hugs its content.
        padR: kb ? Math.max(0, Math.round(kb.x - fb.x)) : 10, padB: kb ? Math.max(0, Math.round(kb.y - fb.y)) : 10,
        sizeX: 'hug', sizeY: 'hug',
      } }];
      let key: string | null = null;
      for (const k of sorted) { key = between(key, null); ops.push({ op: 'move', id: k.id, parent: n.id, key }); }
      this.store.change(ops);
      return;
    }
    const boxes = ids.map((id) => this.box(id)!).filter(Boolean);
    const b = bounds(boxes)!;
    const row = boxes.length > 1 && (Math.max(...boxes.map((x) => x.x)) - Math.min(...boxes.map((x) => x.x))) > (Math.max(...boxes.map((x) => x.y)) - Math.min(...boxes.map((x) => x.y)));
    const sorted = [...boxes].sort((a, c) => (row ? a.x - c.x : a.y - c.y));
    // Wrap in position order, then turn layout on.
    const frame = this.wrap('frame', { fill: null, clip: false });
    if (!frame) return;
    const ops: Op[] = [{ op: 'set', id: frame, props: { layout: row ? 'row' : 'column', gap: 10, padL: 0, padT: 0, padR: 0, padB: 0, sizeX: 'hug', sizeY: 'hug', w: Math.round(b.w), h: Math.round(b.h) } }];
    let key: string | null = null;
    for (const k of sorted) { key = between(key, null); ops.push({ op: 'move', id: k.id, parent: frame, key }); }
    this.store.change(ops);
  }

  /** Turns auto layout off, leaving every layer where it is now. */
  removeAutoLayout(id: string) {
    const fb = this.box(id);
    if (!fb) return;
    const ops: Op[] = [{ op: 'set', id, props: { layout: null, w: Math.round(fb.w), h: Math.round(fb.h), sizeX: null, sizeY: null } }];
    for (const c of fb.children) if (c.real) ops.push({ op: 'set', id: c.id, props: { x: Math.round(c.x - fb.x), y: Math.round(c.y - fb.y), w: Math.round(c.w), h: Math.round(c.h) } });
    this.change(ops);
  }

  /** Ctrl+Alt+K: a selected frame becomes a component; other selections are wrapped in a new component. */
  createComponent() {
    if (!this.guard()) return;
    const ids = this.topSelection();
    if (!ids.length) return;
    const n = this.store.get(ids[0])!;
    if (ids.length === 1 && n.type === 'component') { this.toast('That is already a component.'); return; }
    if (this.store.ancestors(n.id).some((a) => a.type === 'component')) { this.toast("Components can't go inside other components. Pick a layer outside one."); return; }
    if (ids.length === 1 && n.type === 'frame') {
      const id = newId();
      const ops: Op[] = [{ op: 'create', node: { ...n, id, type: 'component', key: this.keyAfter(n.id), name: n.name?.startsWith('Frame') ? this.nameFor('component') : n.name } }];
      for (const c of this.store.children(n.id)) ops.push({ op: 'move', id: c.id, parent: id, key: c.key! });
      // Prototype links to the frame now point at the component.
      for (const o of this.store.nodes.values()) if (o.onClick?.to === n.id) ops.push({ op: 'set', id: o.id, props: { onClick: { ...o.onClick, to: id } } });
      ops.push({ op: 'delete', id: n.id });
      if (this.store.change(ops)) this.select([id]);
      return;
    }
    this.wrap('component', { fill: null, clip: false });
  }

  createInstance(componentId: string, at?: { x: number; y: number }) {
    if (!this.guard()) return;
    const comp = this.store.get(componentId);
    const cb = this.layout().L.boxes.get(componentId) ?? new Layout(this.store, canvasMeasurer).layer(componentId);
    if (!comp || !cb) return;
    const p = at ?? this.toWorld(this.viewport.w / 2, this.viewport.h / 2);
    let parent = this.containerAt(p.x, p.y)?.id ?? this.pageId;
    if (parent === componentId || this.store.isAncestor(componentId, parent)) parent = this.pageId;
    const id = this.createLayer('instance', parent, p.x - cb.w / 2, p.y - cb.h / 2, cb.w, cb.h, { componentId, name: comp.name, sizeX: comp.sizeX, sizeY: comp.sizeY });
    if (id) this.select([id]);
  }

  /** Replaces an instance with ordinary layers that look the same (overrides kept). */
  detach(instanceId: string) {
    if (!this.guard()) return;
    const inst = this.store.get(instanceId);
    const ib = this.box(instanceId);
    if (!inst || inst.type !== 'instance' || !ib) return;
    const comp = this.store.get(inst.componentId);
    if (!comp) return;
    const frameId = newId();
    const { id: _i, type: _t, parent: _p, key: _k, name: _n, x: _x, y: _y, description: _d, ...compProps } = comp;
    const { componentId: _c, overrides, ...own } = inst;
    void _i; void _t; void _p; void _k; void _n; void _x; void _y; void _d; void _c;
    const ops: Op[] = [{ op: 'create', node: { ...compProps, ...own, vars: { ...comp.vars, ...inst.vars }, id: frameId, type: 'frame', key: this.keyAfter(instanceId) } }];
    const copyChildren = (fromId: string, toId: string, ov: Record<string, Record<string, unknown>>) => {
      for (const c of this.store.children(fromId)) {
        const id = newId();
        const own = ov[c.id] ?? {};
        const nested: Record<string, Record<string, unknown>> = {};
        for (const [k, v] of Object.entries(ov)) if (k.startsWith(c.id + '/')) nested[k.slice(c.id.length + 1)] = v;
        const node: DNode = { ...c, ...own, id, parent: toId } as DNode;
        if (c.type === 'instance') node.overrides = { ...(c.overrides ?? {}), ...nested };
        ops.push({ op: 'create', node });
        if (c.type !== 'instance') copyChildren(c.id, id, nested);
      }
    };
    copyChildren(comp.id, frameId, overrides ?? {});
    ops.push({ op: 'delete', id: instanceId });
    if (this.store.change(ops)) this.select([frameId]);
  }

  /** Moves the selection one step up or down in its parent (Ctrl+] / Ctrl+[), or to the very top / bottom. */
  reorder(dir: 1 | -1, all = false) {
    const ops: Op[] = [];
    for (const id of this.topSelection()) {
      const n = this.store.get(id)!;
      const kids = this.store.children(n.parent!);
      const i = kids.findIndex((k) => k.id === id);
      let key: string | null = null;
      if (dir > 0 && i < kids.length - 1) key = all ? between(kids[kids.length - 1].key, null) : between(kids[i + 1].key, kids[i + 2]?.key ?? null);
      if (dir < 0 && i > 0) key = all ? between(null, kids[0].key) : between(kids[i - 2]?.key ?? null, kids[i - 1].key);
      if (key) ops.push({ op: 'move', id, parent: n.parent!, key });
    }
    this.change(ops);
  }

  nudge(dx: number, dy: number) {
    const ops: Op[] = [];
    for (const id of this.topSelection()) {
      const n = this.store.get(id)!;
      if (hasLayout(this.store.get(n.parent)!) && !n.absolute) continue;
      ops.push({ op: 'set', id, props: { x: (n.x ?? 0) + dx, y: (n.y ?? 0) + dy } });
    }
    this.change(ops);
  }

  align(how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') {
    const ids = this.topSelection().filter((id) => { const p = this.store.get(this.store.get(id)!.parent); return !(p && hasLayout(p) && !this.store.get(id)!.absolute); });
    const boxes = ids.map((id) => this.box(id)!).filter(Boolean);
    if (!boxes.length) return;
    const area = boxes.length > 1 ? bounds(boxes)! : boxes[0].parent ?? null;
    if (!area) return;
    const ops: Op[] = [];
    for (const b of boxes) {
      const n = this.store.get(b.id)!;
      let x = b.x, y = b.y;
      if (how === 'left') x = area.x; if (how === 'right') x = area.x + area.w - b.w; if (how === 'hcenter') x = area.x + (area.w - b.w) / 2;
      if (how === 'top') y = area.y; if (how === 'bottom') y = area.y + area.h - b.h; if (how === 'vcenter') y = area.y + (area.h - b.h) / 2;
      ops.push({ op: 'set', id: b.id, props: { x: Math.round((n.x ?? 0) + x - b.x), y: Math.round((n.y ?? 0) + y - b.y) } });
    }
    this.change(ops);
  }

  // ------------------------------------------------------------------ pages
  addPage(site?: string) {
    const id = newId();
    const n = this.store.pages().filter((p) => (p.site ?? SHARED) === (site ?? SHARED)).length + 1;
    const name = site ? `${this.partName(site)} page ${n}` : `Page ${n}`;
    if (this.change([{ op: 'create', node: { id, type: 'page', parent: ROOT, key: this.endKey(ROOT), name, ...(site ? { site } : {}) } }])) this.setPage(id);
  }

  // ------------------------------------------------------------------ multi-site
  partName(part: string) { return part === SHARED ? 'Shared' : this.sites.find((s) => s.key === part)?.name ?? this.store.site(part)?.name ?? part; }
  partLabel(part: string) { return partLabel(part, this.sites.length ? this.sites : this.store.sites().map((s) => ({ key: s.siteKey!, name: s.name ?? s.siteKey! }))); }
  partOf(id: string | undefined) { return partOf((x) => this.store.get(x), id); }
  /** Whether this person may change a part (and so whatever is on its pages). */
  mayChange(part: string) { return this.canEdit && canWorkOn(this.me, part); }
  /** The part the current page belongs to. */
  currentPart() { return this.partOf(this.pageId); }

  /** Adds one of the workspace's sites to this file, with a first page for it. */
  addSite(site: Site) {
    if (this.store.site(site.key)) { this.toast(`${site.name} is already in this file.`); return; }
    const pageId = newId();
    const ok = this.change([
      { op: 'create', node: { id: newId(), type: 'site', parent: ROOT, key: this.endKey(ROOT), siteKey: site.key, name: site.name } },
      { op: 'create', node: { id: pageId, type: 'page', parent: ROOT, key: between(this.endKey(ROOT), null), name: `${site.name} home`, site: site.key } },
    ]);
    if (ok) this.setPage(pageId);
  }

  removeSite(key: string) {
    const node = this.store.site(key);
    if (!node) return;
    const pages = this.store.pages().filter((p) => p.site === key);
    if (this.store.pages().length - pages.length < 1) { this.toast('A file needs at least one page outside the site. Add a shared page first.'); return; }
    if (!confirm(`Remove ${node.name} from this file, with its ${pages.length} page${pages.length === 1 ? '' : 's'} and token overrides?`)) return;
    this.change([...pages.map((p) => ({ op: 'delete', id: p.id }) as Op), { op: 'delete', id: node.id }]);
  }

  // ------------------------------------------------------------------ draft, reviews and approval
  async loadDraft() {
    if (this.approvedView) return;
    try { this.draft = await api.draftStatus(this.fileId); this.emit(); } catch { /* shown as unknown */ }
  }
  private scheduleDraft() {
    window.clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => void this.loadDraft(), 2500);
  }
  /** Resolves when every edit has reached the server (before taking a snapshot for a review). */
  async saved(timeoutMs = 8000) {
    this.store.flush();
    const t0 = Date.now();
    while ((this.store.pending.length || this.store.outbox.length) && Date.now() - t0 < timeoutMs) await new Promise((r) => setTimeout(r, 100));
    if (this.store.pending.length || this.store.outbox.length) throw new Error("Some edits haven't reached the server yet. Check the connection and try again.");
  }

  /** Parts with draft changes this person can send for review. */
  changedParts() { return (this.draft?.changes ?? []).filter((c) => canWorkOn(this.me, c.part)); }
  deletePage(id: string) {
    if (this.store.pages().length <= 1) { this.toast("A file needs at least one page."); return; }
    if (!confirm(`Delete page "${this.store.get(id)?.name}" and everything on it?`)) return;
    this.change([{ op: 'delete', id }]);
  }

  // ------------------------------------------------------------------ published library (read by Keystone and other MCP clients)
  library: { version: number; publishedUtc?: string; publishedBy?: string; components?: number; approvedVersion?: number } | null = null;
  publishing = false;
  async loadLibrary() { try { this.library = await api.library(this.fileId); this.emit(); } catch { /* shown as unknown */ } }

  /** The approved version's components and tokens (shared and per site), as one new library version. Approvers only. */
  async publishLibrary() {
    if (!this.canApprove) { this.toast('Approvers publish. Ask for a review of your changes.'); return; }
    if (this.publishing) return;
    this.publishing = true;
    this.emit();
    try {
      const r = await publishApproved(this.fileId);
      this.library = { ...r, components: r.components };
      void saveApprovedThumbnail(this.fileId).catch(() => {});
      this.toast(`Published library version ${r.version} from approved version ${r.approvedVersion}: ${r.components} component${r.components === 1 ? '' : 's'}, ${r.collections} token collection${r.collections === 1 ? '' : 's'}${r.sites ? `, ${r.sites} site${r.sites === 1 ? '' : 's'}` : ''}.`);
    } catch (e) { this.toast((e as Error).message); }
    finally { this.publishing = false; this.emit(); }
  }

  // ------------------------------------------------------------------ thumbnails for the file list
  private scheduleThumbnail() {
    if (!this.canEdit) return;
    window.clearTimeout(this.thumbTimer);
    const wait = Math.max(5000, 30000 - (Date.now() - this.lastThumb));
    this.thumbTimer = window.setTimeout(() => void this.saveThumbnail(), wait);
  }
  async saveThumbnail() {
    if (!this.canEdit || !this.loaded) return;
    this.dirtySinceThumb = false;
    this.lastThumb = Date.now();
    const blob = await thumbnail(this.store, this.images);
    if (blob) { try { await api.setThumbnail(this.fileId, blob); } catch { /* not important */ } }
  }
}

export function isFrameLike(n: DNode) { return (n.type === 'frame' || n.type === 'component') ; }

export function bounds(rs: Rect[]): Rect | null {
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}

export function* walkNodes(store: DocStore, id: string): Generator<DNode> {
  for (const c of store.children(id)) { yield c; yield* walkNodes(store, c.id); }
}

function orderParentsFirst(ops: Op[]): Op[] {
  const created = new Set<string>();
  const ids = new Set(ops.filter((o) => o.op === 'create').map((o) => (o as { node: DNode }).node.id));
  const out: Op[] = [];
  let rest = ops;
  while (rest.length) {
    const next: Op[] = [];
    for (const o of rest) {
      if (o.op !== 'create') { out.push(o); continue; }
      const deps = [o.node.parent, o.node.type === 'instance' ? o.node.componentId : undefined].filter((d) => d && ids.has(d)) as string[];
      if (deps.every((d) => created.has(d))) { out.push(o); created.add(o.node.id); } else next.push(o);
    }
    if (next.length === rest.length) { out.push(...next); break; }
    rest = next;
  }
  return out;
}

export { walk };
