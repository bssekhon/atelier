// The live connection to a file: our edits out, everyone's edits, acks and presence in. Reconnects by itself.
import type { DNode, Op } from './model';
import type { DocStore } from './store';

export interface Presence { page?: string; cursor?: { x: number; y: number } | null; selection?: string[]; viewport?: { x: number; y: number; zoom: number } }
export interface Peer { connectionId: string; userId: string; name: string; color: string; canEdit: boolean; presence?: Presence | null }

export type Status = 'connecting' | 'live' | 'offline';

export class Sync {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private ping = 0;
  private presenceTimer: number | null = null;
  private nextPresence: Presence | null = null;
  me: Peer | null = null;
  peers = new Map<string, Peer>();
  status: Status = 'connecting';
  onChange: () => void = () => {};
  onInit: () => void = () => {};
  /** The server says something outside the document changed ("comments"). */
  onSignal: (what: string) => void = () => {};

  /** Set when this is a read-only view of the approved version (viewers, or ?version=approved): its number. */
  approved: number | null = null;

  constructor(private fileId: string, private store: DocStore, private query?: string) {
    store.send = (b) => this.raw({ t: 'ops', batch: b.id, ops: b.ops });
    this.connect();
  }

  private connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/files/${this.fileId}${this.query ? '?' + this.query : ''}`);
    this.ws = ws;
    this.status = 'connecting';
    this.onChange();
    ws.onmessage = (e) => this.message(JSON.parse(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.status = 'offline';
      this.peers.clear();
      window.clearInterval(this.ping);
      this.onChange();
      if (!this.closed) window.setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.retry++));
    };
  }

  private message(m: Record<string, unknown>) {
    switch (m.t) {
      case 'init': {
        this.retry = 0;
        this.status = 'live';
        this.me = m.me as Peer;
        this.approved = typeof m.approved === 'number' ? m.approved : null;
        this.peers = new Map((m.peers as Peer[]).filter((p) => p.connectionId !== this.me!.connectionId).map((p) => [p.connectionId, p]));
        this.store.load(m.nodes as DNode[], m.v as number);
        window.clearInterval(this.ping);
        this.ping = window.setInterval(() => this.raw({ t: 'ping' }), 25000);
        if (this.nextPresence) this.raw({ t: 'presence', presence: this.nextPresence });
        this.onInit();
        break;
      }
      case 'ops': this.store.remote(m.ops as Op[], m.v as number); break;
      case 'ack': this.store.ack(m.batch as string, m.v as number); if (!this.store.pending.length) this.onChange(); break;
      case 'reject': this.store.reject(m.batch as string, m.reason as string); break;
      case 'join': { const p = m.peer as Peer; this.peers.set(p.connectionId, p); break; }
      case 'leave': this.peers.delete(m.connectionId as string); break;
      case 'comments': this.onSignal('comments'); return;
      case 'presence': {
        const p = this.peers.get(m.from as string);
        if (p) this.peers.set(p.connectionId, { ...p, presence: m.presence as Presence });
        break;
      }
    }
    if (m.t !== 'ops' && m.t !== 'ack' && m.t !== 'pong') this.onChange();
  }

  /** Cursor, selection and page: sent at most every 50 ms. */
  presence(p: Presence) {
    this.nextPresence = { ...this.nextPresence, ...p };
    if (this.presenceTimer != null) return;
    this.presenceTimer = window.setTimeout(() => {
      this.presenceTimer = null;
      if (this.nextPresence) this.raw({ t: 'presence', presence: this.nextPresence });
    }, 50);
  }

  private raw(m: unknown) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  close() { this.closed = true; this.store.flush(); window.clearInterval(this.ping); this.ws?.close(); }
}
