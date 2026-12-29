// The client's copy of a file. `confirmed` is the server's state as far as we've heard; `nodes` is what we show: confirmed
// plus our own edits the server hasn't acknowledged yet (pending batches, then the outbox not yet sent). Our edits win on
// screen until the server orders them; after that the server's order decides, the same for everyone.
import { applyOps, DNode, DocError, inverseOps, librarySource, Op, partOf, ROOT } from './model';
import { atBreakpoint, BP_PROPS, Breakpoint, constraintOps } from './responsive';
import { compareKeys } from './fractional';

export interface Batch { id: string; ops: Op[] }

type Listener = () => void;

export class DocStore {
  confirmed = new Map<string, DNode>();
  nodes = new Map<string, DNode>();
  version = 0;
  pending: Batch[] = [];
  outbox: Op[] = [];
  /** Bumped on every change (for React); `structure` only when layers are added, removed or moved. */
  revision = 0;
  structure = 0;
  private childCache = new Map<string, DNode[]>();
  private childCacheStructure = -1;
  private childCacheRevision = -1;
  private listeners = new Set<Listener>();
  private undoStack: Op[][] = [];
  private redoStack: Op[][] = [];
  private group: Op[] | null = null;
  send: ((b: Batch) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  /** Which parts ("shared" or a site key) this person may change; unset = all. */
  mayChange: ((part: string) => boolean) | null = null;
  refusal: ((part: string) => string) | null = null;
  private flushTimer: number | null = null;

  load(nodes: DNode[], version: number) {
    this.confirmed = new Map(nodes.map((n) => [n.id, n]));
    this.version = version;
    this.rebuild();
    // Edits made while disconnected go again (the server refuses any that no longer fit).
    for (const b of this.pending) this.send?.(b);
  }

  subscribe(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  private emit(structural: boolean) {
    this.revision++;
    if (structural) this.structure++;
    for (const l of this.listeners) l();
  }

  // ------------------------------------------------------------------ breakpoints
  /**
   * The breakpoint being designed (null: the base, desktop). Inside frames and components marked responsive, reads give the
   * layer as it is at that width, and edits to layout properties go to that breakpoint's overrides (bp[id]).
   */
  breakpoint: Breakpoint | null = null;
  private viewCache = new Map<string, DNode>();
  private viewRevision = -1;
  setBreakpoint(bp: Breakpoint | null) { this.breakpoint = bp; this.viewRevision = -1; this.childCacheRevision = -1; this.emit(false); }
  /** The node as stored, without the breakpoint view. */
  base(id: string | undefined) { return id ? this.nodes.get(id) : undefined; }
  /** The responsive top-level frame or component a node is in (or is), if any. */
  responsiveRoot(id: string | undefined): DNode | undefined {
    for (let n = this.nodes.get(id ?? ''); n; n = this.nodes.get(n.parent ?? '')) {
      const p = this.nodes.get(n.parent ?? '');
      if (!p || p.type === 'page') return n.responsive ? n : undefined;
    }
    return undefined;
  }

  get(id: string | undefined) {
    const raw = id ? this.nodes.get(id) : undefined;
    if (!raw || !this.breakpoint) return raw;
    if (this.viewRevision !== this.revision) { this.viewCache.clear(); this.viewRevision = this.revision; }
    const hit = this.viewCache.get(raw.id);
    if (hit) return hit;
    const root = this.responsiveRoot(raw.id);
    const v = root ? atBreakpoint(raw, this.breakpoint, root.id === raw.id) : raw;
    this.viewCache.set(raw.id, v);
    return v;
  }

  /**
   * Edits as they're stored: at a breakpoint, layout properties of layers in responsive frames go to bp[breakpoint] (a value
   * equal to the base one clears the override); in the base design, resizing a plain frame moves its layers by their constraints.
   */
  private rewrite(ops: Op[]): Op[] {
    const out: Op[] = [];
    for (const op of ops) {
      if (op.op !== 'set') { out.push(op); continue; }
      const raw = this.nodes.get(op.id);
      if (!raw) { out.push(op); continue; }
      if (!this.breakpoint) {
        out.push(op);
        if ((op.props.w !== undefined || op.props.h !== undefined) && (raw.type === 'frame' || raw.type === 'component') && raw.layout !== 'row' && raw.layout !== 'column' && raw.w !== undefined && raw.h !== undefined)
          out.push(...constraintOps(this.children(raw.id), { w: raw.w, h: raw.h }, { w: op.props.w as number | undefined, h: op.props.h as number | undefined }));
        continue;
      }
      if (!this.responsiveRoot(raw.id)) { out.push(op); continue; }
      const bpId = this.breakpoint.id;
      const all = { ...((raw.bp as Record<string, Record<string, unknown>> | undefined) ?? {}) };
      const mine = { ...(all[bpId] ?? {}) };
      const rest: Record<string, unknown> = {};
      let touched = false;
      for (const [k, v] of Object.entries(op.props)) {
        if (!BP_PROPS.has(k)) { rest[k] = v; continue; }
        touched = true;
        if (v === null || v === undefined || JSON.stringify(v) === JSON.stringify(raw[k as keyof DNode])) delete mine[k]; else mine[k] = v;
      }
      if (touched) { if (Object.keys(mine).length) all[bpId] = mine; else delete all[bpId]; rest.bp = Object.keys(all).length ? all : null; }
      out.push({ op: 'set', id: op.id, props: rest });
    }
    return out;
  }

  /** Children in order (cached until the next change). */
  children(id: string): DNode[] {
    if (this.childCacheRevision !== this.revision) {
      if (this.childCacheStructure !== this.structure) {
        const m = new Map<string, DNode[]>();
        for (const n of this.nodes.values()) if (n.parent) { const a = m.get(n.parent); if (a) a.push(n); else m.set(n.parent, [n]); }
        for (const a of m.values()) a.sort((x, y) => compareKeys(x.key!, y.key!) || compareKeys(x.id, y.id));
        this.childCache = m;
        this.childCacheStructure = this.structure;
      } else {
        // Same structure: swap in the current node objects.
        for (const [p, a] of this.childCache) this.childCache.set(p, a.map((n) => this.nodes.get(n.id) ?? n));
      }
      this.childCacheRevision = this.revision;
    }
    const list = this.childCache.get(id) ?? [];
    return this.breakpoint ? list.map((n) => this.get(n.id) ?? n) : list;
  }

  pages() { return this.children(ROOT).filter((n) => n.type === 'page'); }
  collections() { return this.children(ROOT).filter((n) => n.type === 'collection'); }
  /** The sites in this file (site nodes). */
  sites() { return this.children(ROOT).filter((n) => n.type === 'site'); }
  site(key: string | undefined) { return key ? this.sites().find((s) => s.siteKey === key) : undefined; }

  ancestors(id: string): DNode[] {
    const out: DNode[] = [];
    for (let n = this.nodes.get(id); n?.parent; n = this.nodes.get(n.parent)) { const p = this.nodes.get(n.parent); if (p) out.push(p); }
    return out;
  }
  pageOf(id: string) { return [this.nodes.get(id), ...this.ancestors(id)].find((n) => n?.type === 'page'); }
  isAncestor(maybeAncestor: string, id: string) { return this.ancestors(id).some((a) => a.id === maybeAncestor); }

  /**
   * Our own edit: shown at once, sent within a few milliseconds (edits close together go as one batch), and undoable
   * unless `undoable` is false (dragging sends many small edits that undo as one group: see begin/end).
   */
  change(ops: Op[], undoable = true): boolean {
    if (!ops.length) return true;
    ops = this.rewrite(ops);
    let inverse: Op[] = [];
    if (undoable) inverse = inverseOps(this.nodes, ops);
    let structural: boolean;
    // Parts of a multi-site file this person can't change (the server refuses those edits too): checked before and after.
    const get = (id: string | undefined) => this.get(id);
    const before = this.mayChange ? ops.flatMap((op) => (op.op === 'create' ? [] : this.nodes.has(op.id) ? [partOf(get, op.id)] : [])) : [];
    // A linked library's copy changes only through Atelier's own updates (the server refuses people's edits, as here).
    const libraryOf = (id: string) => { const src = librarySource(get, id); return src ? [...this.nodes.values()].find((n) => n.library?.fileId === src && n.type === 'page')?.library?.name ?? 'a linked library' : null; };
    for (const op of ops) {
      const lib = op.op === 'create' ? (op.node.library ? 'x' : this.nodes.has(op.node.parent ?? '') ? libraryOf(op.node.parent!) : null) : op.op === 'set' && 'library' in (op.props ?? {}) ? 'x' : this.nodes.has(op.id) ? libraryOf(op.id) : null;
      const target = op.op === 'move' ? libraryOf(op.parent) : null;
      if (lib || target) { this.onError?.(lib === 'x' ? 'Only Atelier links libraries: use Libraries in the Assets panel.' : `This comes from ${lib ?? target}: change it in that file, then update the components here.`); return false; }
    }
    try {
      const applied = applyOps(this.nodes, ops);
      structural = applied.structural;
      if (this.mayChange) {
        const after = ops.flatMap((op) => { const id = op.op === 'create' ? op.node.id : op.id; return this.nodes.has(id) ? [partOf(get, id)] : []; });
        const refused = [...before, ...after].find((part) => !this.mayChange!(part));
        if (refused !== undefined) { applied.undo(); throw new DocError(this.refusal?.(refused) ?? "You can't change that part of the file."); }
      }
    }
    catch (e) { this.onError?.((e as Error).message); return false; }
    this.outbox.push(...ops);
    if (undoable) {
      if (this.group) this.group.unshift(...inverse);
      else { this.undoStack.push(inverse); if (this.undoStack.length > 200) this.undoStack.shift(); }
      this.redoStack = [];
    }
    this.scheduleFlush();
    this.emit(structural);
    return true;
  }

  /** Groups the edits until end() into one undo step (a drag, a resize). */
  begin() { this.group ??= []; }
  end() {
    const g = this.group;
    this.group = null;
    if (g?.length) { this.undoStack.push(g); this.redoStack = []; }
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() { this.step(this.undoStack, this.redoStack); }
  redo() { this.step(this.redoStack, this.undoStack); }
  private step(from: Op[][], to: Op[][]) {
    const ops = from.pop();
    if (!ops) return;
    const inverse = inverseOps(this.nodes, ops);
    try { const { structural } = applyOps(this.nodes, ops); this.outbox.push(...ops); to.push(inverse); this.scheduleFlush(); this.emit(structural); }
    catch (e) { this.onError?.(`Couldn't undo that: ${(e as Error).message}`); }
  }

  private scheduleFlush() {
    if (this.flushTimer != null) return;
    this.flushTimer = window.setTimeout(() => { this.flushTimer = null; this.flush(); }, 30);
  }

  flush() {
    if (!this.outbox.length) return;
    const ops = compact(this.outbox);
    this.outbox = [];
    // Large edits (a big paste) go in pieces under the server's limit; each piece is still all or nothing.
    for (let i = 0; i < ops.length; i += 1500) {
      const b: Batch = { id: Math.random().toString(36).slice(2, 12), ops: ops.slice(i, i + 1500) };
      this.pending.push(b);
      this.send?.(b);
    }
  }

  // ---- from the server
  remote(ops: Op[], version: number) {
    let structural = false;
    try { structural = applyOps(this.confirmed, ops).structural; }
    catch (e) { console.warn('A remote edit did not apply; reloading may be needed.', e); }
    this.version = version;
    if (!this.pending.length && !this.outbox.length) {
      // Nothing of ours in flight: show the server's state as it is.
      try { applyOps(this.nodes, ops); } catch { this.nodes = new Map(this.confirmed); structural = true; }
      this.emit(structural);
    } else this.rebuild();
  }

  ack(batchId: string, version: number) {
    const i = this.pending.findIndex((b) => b.id === batchId);
    if (i < 0) return;
    const [b] = this.pending.splice(i, 1);
    try { applyOps(this.confirmed, b.ops); } catch { /* already reflected in a later rebuild */ }
    this.version = version;
  }

  reject(batchId: string, reason: string) {
    const i = this.pending.findIndex((b) => b.id === batchId);
    if (i >= 0) this.pending.splice(i, 1);
    this.onError?.(reason);
    this.rebuild();
  }

  /** nodes = confirmed + everything of ours not yet acknowledged (a batch that no longer applies is dropped). */
  private rebuild() {
    const next = new Map(this.confirmed);
    this.pending = this.pending.filter((b) => { try { applyOps(next, b.ops); return true; } catch { return false; } });
    if (this.outbox.length) { try { applyOps(next, this.outbox); } catch { this.outbox = []; } }
    this.nodes = next;
    this.emit(true);
  }

  toJSON() { return [...this.nodes.values()]; }
}

/** Merges consecutive sets of the same node (a drag sends many), keeping order otherwise. */
export function compact(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (op.op === 'set' && last?.op === 'set' && last.id === op.id) out[out.length - 1] = { op: 'set', id: op.id, props: { ...last.props, ...op.props } };
    else out.push(op);
  }
  return out;
}
