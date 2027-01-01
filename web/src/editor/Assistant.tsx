// The design assistant: a chat over the canvas. Each answer may carry a proposal (operations) that the designer applies with
// one click; it goes through the normal editing path (permissions, breakpoints, undo), so Ctrl+Z takes it back.
import { useEffect, useRef, useState } from 'react';
import { api, AssistantProposal } from '../api';
import { Box } from '../doc/layout';
import { Op } from '../doc/model';
import { drawBoxes } from '../doc/render';
import { bounds, EditorCtl } from './controller';

interface Msg { role: 'user' | 'assistant'; text: string; proposal?: AssistantProposal; state?: 'new' | 'applied' | 'discarded' | 'failed'; error?: boolean }

/** A picture of what the designer is looking at (the selection, or the page's frames in view), for the assistant to see. */
async function picture(ctl: EditorCtl): Promise<string | undefined> {
  let boxes: Box[] = ctl.selection.map((id) => ctl.box(id)).filter((b): b is Box => !!b);
  if (!boxes.length) {
    const L = ctl.layout().L;
    const top = L.page(ctl.pageId).filter((b) => b.node.visible !== false);
    const c = ctl.camera;
    const v = { x: c.x, y: c.y, w: ctl.viewport.w / c.zoom, h: ctl.viewport.h / c.zoom };
    boxes = top.filter((b) => b.x < v.x + v.w && b.x + b.w > v.x && b.y < v.y + v.h && b.y + b.h > v.y);
    if (!boxes.length) boxes = top.slice(0, 1);
  }
  const b = bounds(boxes);
  if (!b || b.w < 1 || b.h < 1) return undefined;
  const s = Math.min(1, 1280 / b.w, 1600 / b.h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(b.w * s)); canvas.height = Math.max(1, Math.round(b.h * s));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await ctl.images.ready(boxes);
  ctx.scale(s, s);
  ctx.translate(-b.x, -b.y);
  drawBoxes(ctx, boxes, { images: ctl.images });
  const url = canvas.toDataURL('image/png');
  return url.length < 3_500_000 ? url : undefined;
}

const SUGGEST_SELECTED = ['Tighten the spacing in this', 'Make this work on mobile', 'Use the file\'s variables for its colours', 'Turn this into a component'];
const SUGGEST_PAGE = ['Add a testimonials section below the hero', 'Add a footer with three columns of links', 'Create a pricing section with three plans'];

export function AssistantPanel({ ctl, onClose }: { ctl: EditorCtl; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { api.assistantStatus().then((s) => setEnabled(s.enabled)).catch(() => setEnabled(false)); input.current?.focus(); }, []);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [msgs, busy]);

  const send = async (message: string) => {
    message = message.trim();
    if (!message || busy) return;
    const history = msgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.proposal ? `${m.text}${m.proposal.ops.length ? ` [proposed ${describe(m.proposal)}; ${m.state === 'applied' ? 'applied' : m.state === 'discarded' ? 'discarded' : 'not applied yet'}]` : ''}` : m.text }));
    setMsgs((m) => [...m, { role: 'user', text: message }]);
    setText('');
    setBusy(true);
    try {
      await ctl.saved();
      const p = await api.assistant(ctl.fileId, {
        message, pageId: ctl.pageId, selection: ctl.selection, history, picture: await picture(ctl).catch(() => undefined), breakpoint: ctl.store.breakpoint?.id ?? null,
      });
      setMsgs((m) => [...m, { role: 'assistant', text: p.reply || (p.ops.length ? 'Here are the changes.' : 'Done.'), proposal: p, state: 'new' }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', text: (e as Error).message, error: true }]);
    } finally { setBusy(false); input.current?.focus(); }
  };

  const apply = (i: number) => {
    const m = msgs[i];
    if (!m.proposal) return;
    const ok = ctl.change(m.proposal.ops as Op[]);
    setMsgs((all) => all.map((x, k) => (k === i ? { ...x, state: ok ? 'applied' : 'failed' } : x)));
    if (ok) {
      const ops = m.proposal.ops as Op[];
      const made = ops.flatMap((o) => (o.op === 'create' ? [o.node] : []));
      const ids = new Set(made.map((n) => n.id));
      const tops = made.filter((n) => !ids.has(n.parent ?? '')).map((n) => n.id);
      const changed = ops.flatMap((o) => (o.op === 'set' || o.op === 'move' ? [o.id] : []));
      const show = [...tops, ...changed].filter((id) => ctl.store.get(id));
      if (show.length) ctl.select(show.slice(0, 50));
    }
  };
  const undo = (i: number) => { ctl.store.undo(); setMsgs((all) => all.map((x, k) => (k === i ? { ...x, state: 'new' } : x))); };

  const suggestions = ctl.selection.length ? SUGGEST_SELECTED : SUGGEST_PAGE;
  return (
    <section className="assistant-panel" aria-label="Design assistant">
      <header>
        <strong>✦ Assistant</strong>
        <span className="muted small">{ctl.selection.length ? `${ctl.selection.length} selected` : 'This page'}</span>
        <span className="gap" />
        {msgs.length > 0 && <button className="small" onClick={() => setMsgs([])} title="Start over">New chat</button>}
        <button className="icon" aria-label="Close the assistant" onClick={onClose}>✕</button>
      </header>
      <div className="assistant-msgs" ref={list} aria-live="polite">
        {enabled === false && <p className="error">The assistant isn't set up on this server: an admin adds an Anthropic API key (<code>Atelier:Ai:ApiKey</code>).</p>}
        {msgs.length === 0 && enabled !== false && <>
          <p className="muted small">Describe a change and the assistant proposes it, using this file's components and variables. You see what it will do before it's applied, and Ctrl+Z takes it back.</p>
          <div className="assistant-suggest">{suggestions.map((s) => <button key={s} className="chip" onClick={() => send(s)} disabled={busy || !ctl.canEdit}>{s}</button>)}</div>
        </>}
        {msgs.map((m, i) => (
          <div key={i} className={`assistant-msg ${m.role}${m.error ? ' error' : ''}`}>
            <div>{m.text}</div>
            {m.proposal && m.proposal.ops.length > 0 && (
              <div className="assistant-proposal">
                <div className="small"><strong>{describe(m.proposal)}</strong></div>
                {m.proposal.notes.map((n) => <div key={n} className="small muted">{n}</div>)}
                {m.state === 'new' && <div className="acts">
                  <button className="primary small" disabled={!ctl.canEdit} onClick={() => apply(i)}>Apply</button>
                  <button className="small" onClick={() => setMsgs((all) => all.map((x, k) => (k === i ? { ...x, state: 'discarded' } : x)))}>Discard</button>
                </div>}
                {m.state === 'applied' && <div className="acts"><span className="small ok">✓ Applied</span>{i === msgs.length - 1 && <button className="small" onClick={() => undo(i)}>Undo</button>}</div>}
                {m.state === 'discarded' && <div className="small muted">Discarded</div>}
                {m.state === 'failed' && <div className="small error">It couldn't be applied (the file may have changed). Ask again.</div>}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="assistant-msg assistant busy">Working on it…</div>}
      </div>
      <form className="assistant-input" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <textarea ref={input} rows={2} value={text} maxLength={4000} disabled={!ctl.canEdit || enabled === false}
          placeholder={ctl.canEdit ? (ctl.selection.length ? 'What should change in the selection?' : 'What would you like to change or add?') : 'You can view this file but not change it.'}
          aria-label="Message to the assistant"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <button className="primary" disabled={busy || !text.trim() || !ctl.canEdit || enabled === false}>Send</button>
      </form>
    </section>
  );
}

function describe(p: AssistantProposal) {
  const parts = [p.created && `${p.created} new`, p.changed && `${p.changed} changed`, p.deleted && `${p.deleted} deleted`].filter(Boolean);
  return parts.length ? `${parts.join(', ')} layer${p.created + p.changed + p.deleted === 1 ? '' : 's'}` : 'No changes';
}
