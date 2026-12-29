// Canvas comments: numbered pins over the canvas (shown with the Comment tool, C, or the Comments tab), a thread popover,
// a composer with @mentions, and the Comments panel. Comments live outside the document: they're never design changes.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, CommentThread, Person } from '../api';
import { initials } from '../pages/Dashboard';
import type { EditorCtl } from './controller';

export const openCount = (ctl: EditorCtl) => ctl.comments.filter((t) => !t.resolved).length;
const pinsShown = (ctl: EditorCtl) => ctl.tool === 'comment' || ctl.tab === 'comments' || !!ctl.openThread || !!ctl.draftComment;

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** People who can see this file, for @mentions (loaded once per file). */
const peopleCache = new Map<string, Promise<Person[]>>();
function usePeople(fileId: string) {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    if (!peopleCache.has(fileId)) peopleCache.set(fileId, api.people(fileId).catch(() => []));
    void peopleCache.get(fileId)!.then(setPeople);
  }, [fileId]);
  return people;
}

/** Text with @mentions picked from a list: typing @ and a few letters suggests people who can see the file. */
function MentionBox({ ctl, placeholder, onSend, autoFocus, busy }: { ctl: EditorCtl; placeholder: string; onSend: (text: string, mentions: string[]) => Promise<boolean>; autoFocus?: boolean; busy?: boolean }) {
  const people = usePeople(ctl.fileId);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Person[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches = query === null ? [] : people.filter((p) => p.id !== ctl.me.id && p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const look = (value: string, caret: number) => {
    const m = /(^|\s)@([\p{L}\p{N} ._-]{0,30})$/u.exec(value.slice(0, caret));
    setQuery(m ? m[2] : null);
    setHi(0);
  };
  const choose = (p: Person) => {
    const t = ref.current!;
    const caret = t.selectionStart;
    const before = text.slice(0, caret).replace(/@([\p{L}\p{N} ._-]{0,30})$/u, `@${p.name} `);
    const next = before + text.slice(caret);
    setText(next);
    setPicked((list) => list.some((x) => x.id === p.id) ? list : [...list, p]);
    setQuery(null);
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(before.length, before.length); });
  };
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    // Only people whose @name is still in the text are mentioned.
    if (await onSend(t, picked.filter((p) => t.includes(`@${p.name}`)).map((p) => p.id))) { setText(''); setPicked([]); }
  };
  return (
    <div className="mention-box">
      <textarea ref={ref} rows={2} value={text} placeholder={placeholder} autoFocus={autoFocus} maxLength={4000} aria-label={placeholder}
        onChange={(e) => { setText(e.target.value); look(e.target.value, e.target.selectionStart); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setHi((hi + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
          if (matches.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); choose(matches[hi]); return; }
          if (e.key === 'Escape' && query !== null) { e.preventDefault(); setQuery(null); return; }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
        }} />
      {matches.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="People to mention">
          {matches.map((p, i) => <li key={p.id} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); choose(p); }}>{p.name} <span className="muted small">{p.role}</span></li>)}
        </ul>
      )}
      <div className="row mention-actions"><span className="muted small">@ to mention · Enter sends · Shift+Enter new line</span><button className="primary" disabled={busy || !text.trim()} onClick={() => void send()}>Send</button></div>
    </div>
  );
}

/** A message's text with its @mentions picked out. */
function MessageText({ text, names }: { text: string; names: string[] }) {
  if (!names.length) return <>{text}</>;
  const re = new RegExp(`(${names.map((n) => '@' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return <>{text.split(re).map((part, i) => names.some((n) => '@' + n === part) ? <strong key={i} className="mention">{part}</strong> : part)}</>;
}

function Thread({ ctl, t, onClose }: { ctl: EditorCtl; t: CommentThread; onClose: () => void }) {
  const people = usePeople(ctl.fileId);
  const names = (ids: string[]) => ids.map((id) => people.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
  const isAdmin = ctl.me.role === 'Admin';
  return (
    <div className="comment-thread" role="dialog" aria-label={`Comment ${t.number}`} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="comment-head">
        <strong>#{t.number}</strong>
        {t.resolved && <span className="badge approved">Resolved by {t.resolvedBy}</span>}
        <div className="grow" />
        <button className="small" onClick={() => void ctl.runComment(() => api.resolveComment(ctl.fileId, t.id, !t.resolved))}>{t.resolved ? 'Reopen' : '✓ Resolve'}</button>
        <button className="icon" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <ol className="comment-messages">
        {t.messages.map((m, i) => (
          <li key={m.id}>
            <div className="comment-meta">
              <span className="avatar small" aria-hidden>{initials({ name: m.by })}</span>
              <strong>{m.by}</strong><span className="muted small">{ago(m.utc)}</span>
              {(m.byId === ctl.me.id || isAdmin) && (i > 0 || isAdmin || t.messages.every((x) => x.byId === ctl.me.id)) && (
                <button className="icon small" aria-label="Delete this message" title={i === 0 ? 'Delete the comment' : 'Delete this message'}
                  onClick={() => (i > 0 || confirm('Delete this comment and its replies?')) && void ctl.runComment(async () => { const r = await api.deleteCommentMessage(ctl.fileId, t.id, m.id); if (!r) onClose(); })}>🗑</button>
              )}
            </div>
            <p className="comment-text"><MessageText text={m.text} names={names(m.mentions)} /></p>
          </li>
        ))}
      </ol>
      <MentionBox ctl={ctl} placeholder="Reply" autoFocus onSend={async (text, mentions) => !!(await ctl.runComment(() => api.replyComment(ctl.fileId, t.id, text, mentions)))} />
    </div>
  );
}

/** The pins over the canvas, the open thread and the new-comment composer. Coordinates are relative to the canvas area. */
export function CommentLayer({ ctl }: { ctl: EditorCtl }) {
  const [busy, setBusy] = useState(false);
  if (!pinsShown(ctl)) return null;
  const visible = ctl.comments.filter((t) => t.pageId === ctl.pageId && (ctl.showResolved || !t.resolved || t.id === ctl.openThread));
  const close = () => { ctl.openThread = null; ctl.draftComment = null; ctl.emit(); };
  const open = visible.find((t) => t.id === ctl.openThread);
  const place = (p: { x: number; y: number }) => { const s = ctl.toScreen(p.x, p.y); return { left: s.x, top: s.y }; };
  const pop = (p: { x: number; y: number }) => {
    const s = ctl.toScreen(p.x, p.y);
    const w = ctl.viewport.w, h = ctl.viewport.h;
    // Beside the pin, kept inside the canvas.
    return { left: Math.max(8, Math.min(s.x + 22, w - 330)), top: Math.max(8, Math.min(s.y - 10, h - 320)) };
  };
  return (
    <div className="comment-layer">
      {visible.map((t) => (
        <button key={t.id} className={'comment-pin' + (t.resolved ? ' resolved' : '') + (t.id === ctl.openThread ? ' on' : '')} style={place(ctl.commentPoint(t))}
          title={`#${t.number} ${t.messages[0]?.by}: ${t.messages[0]?.text.slice(0, 80)}`} aria-label={`Comment ${t.number}${t.resolved ? ' (resolved)' : ''}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => { ctl.openThread = t.id === ctl.openThread ? null : t.id; ctl.draftComment = null; ctl.emit(); }}>
          {t.number}
        </button>
      ))}
      {open && <div className="comment-pop" style={pop(ctl.commentPoint(open))}><Thread ctl={ctl} t={open} onClose={close} /></div>}
      {ctl.draftComment && (
        <>
          <span className="comment-pin draft" style={place(ctl.commentPoint(ctl.draftComment))} aria-hidden>+</span>
          <div className="comment-pop" style={pop(ctl.commentPoint(ctl.draftComment))} onPointerDown={(e) => e.stopPropagation()}>
            <div className="comment-thread" role="dialog" aria-label="New comment" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
              <div className="comment-head"><strong>New comment</strong><div className="grow" /><button className="icon" aria-label="Cancel" onClick={close}>✕</button></div>
              <MentionBox ctl={ctl} placeholder="Add a comment" autoFocus busy={busy} onSend={async (text, mentions) => {
                setBusy(true);
                const t = await ctl.runComment(() => api.addComment(ctl.fileId, ctl.draftComment!, text, mentions));
                setBusy(false);
                if (t) { ctl.draftComment = null; ctl.openThread = t.id; ctl.emit(); }
                return !!t;
              }} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Every thread in the file: open first, then (if shown) resolved, newest activity first. */
export function CommentsPanel({ ctl }: { ctl: EditorCtl }) {
  const pages = useMemo(() => new Map(ctl.store.pages().map((p) => [p.id, p.name ?? 'Page'])), [ctl.store.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = ctl.comments.filter((t) => ctl.showResolved || !t.resolved).sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.updatedUtc.localeCompare(a.updatedUtc));
  return (
    <div className="panel-body comments-panel">
      <div className="row">
        <button className={ctl.tool === 'comment' ? 'primary' : ''} onClick={() => ctl.setTool(ctl.tool === 'comment' ? 'select' : 'comment')}>{ctl.tool === 'comment' ? 'Click the canvas to pin…' : '💬 Add comment (C)'}</button>
        <label className="check small"><input type="checkbox" checked={ctl.showResolved} onChange={(e) => { ctl.showResolved = e.target.checked; ctl.emit(); }} /> Show resolved</label>
      </div>
      {list.length === 0 ? <p className="muted small pad">{ctl.comments.length ? 'No open comments.' : 'No comments yet. Pick the comment tool (C) and click anywhere on the canvas; @ mentions people who can see this file.'}</p> : (
        <ul className="comment-list">
          {list.map((t) => (
            <li key={t.id}>
              <button className={'comment-item' + (t.id === ctl.openThread ? ' on' : '') + (t.resolved ? ' resolved' : '')} onClick={() => ctl.revealComment(t.id)}>
                <span className="comment-pin static">{t.number}</span>
                <span className="comment-item-body">
                  <span className="small"><strong>{t.messages[0]?.by}</strong> <span className="muted">· {pages.get(t.pageId) ?? 'a removed page'} · {ago(t.updatedUtc)}</span></span>
                  <span className="comment-snippet">{t.messages[0]?.text}</span>
                  {t.messages.length > 1 && <span className="muted small">{t.messages.length - 1} repl{t.messages.length === 2 ? 'y' : 'ies'}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
