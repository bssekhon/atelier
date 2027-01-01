import { useEffect, useState } from 'react';
import { api, Person } from '../api';
import { Dialog } from '../pages/Users';
import { navigate } from '../router';
import type { EditorCtl } from './controller';
import { suggestPatterns } from '../doc/patterns';
import { PatternHint } from './DesignPanel';

/** Sends draft changes for review: which parts, a note, and who should look. */
export function ReviewDialog({ ctl, onClose }: { ctl: EditorCtl; onClose: () => void }) {
  const changes = ctl.draft?.changes ?? [];
  const mine = ctl.changedParts().map((c) => c.part);
  const [scopes, setScopes] = useState<string[]>(mine);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void ctl.loadDraft(); api.people(ctl.fileId).then(setPeople, () => {}); }, [ctl]);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const others = people.filter((p) => p.id !== ctl.me.id);
  const approvers = others.filter((p) => p.role === 'Approver' || p.role === 'Admin');
  const rest = others.filter((p) => !approvers.includes(p));
  const open = ctl.draft?.openReviews ?? [];

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await ctl.saved();
      const r = await api.requestReview(ctl.fileId, { title: title.trim(), note: note.trim(), scopes, reviewerIds: reviewers });
      ctl.toast(`Review #${r.number} sent. Share its link with anyone who should look.`);
      void ctl.loadDraft();
      onClose();
      navigate(`/reviews/${r.id}`);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <Dialog title="Ask for a review" onClose={onClose} wide>
      {changes.length === 0 ? <p>The draft is the same as the approved version (v{ctl.draft?.approved.number ?? 0}). There's nothing to review yet.</p> : (
        <form className="form" onSubmit={send}>
          <ChecksNote ctl={ctl} onOpen={onClose} />
          <p className="muted small">Your edits stay in the draft. Approvers see exactly what's in the draft now; when one approves, those parts become the approved version (what viewers, the present view and Keystone see). You can keep working meanwhile: later edits aren't part of this review unless you update it.</p>
          <fieldset>
            <legend>What to review</legend>
            {changes.map((c) => {
              const can = mine.includes(c.part);
              return (
                <div key={c.part} className="review-part">
                  <label className="check">
                    <input type="checkbox" disabled={!can} checked={scopes.includes(c.part)} onChange={() => setScopes(toggle(scopes, c.part))} />
                    <strong>{ctl.partLabel(c.part)}</strong>
                    <span className="muted small">{summary(c)}{can ? '' : ' · not yours to send'}</span>
                  </label>
                  <ul className="changed-items">
                    {c.items.slice(0, 8).map((i) => <li key={i.id}><span className={'chg ' + i.change}>{i.change}</span> {i.name}{i.page && i.page !== i.name ? <span className="muted"> · {i.page}</span> : null}</li>)}
                    {c.items.length > 8 && <li className="muted">and {c.items.length - 8} more</li>}
                  </ul>
                </div>
              );
            })}
          </fieldset>
          <Patterns ctl={ctl} />
          <label>Title<input value={title} placeholder="For example: New homepage hero" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></label>
          <label>Note for reviewers<textarea rows={3} value={note} placeholder="What changed and what to look at" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></label>
          <fieldset>
            <legend>Ask these people <span className="muted small">(optional: any approver with access can approve)</span></legend>
            <div className="people-pick">
              {[...approvers, ...rest].map((p) => (
                <label key={p.id} className="check"><input type="checkbox" checked={reviewers.includes(p.id)} onChange={() => setReviewers(toggle(reviewers, p.id))} /> {p.name} <span className="muted small">{p.role}</span></label>
              ))}
            </div>
          </fieldset>
          {open.length > 0 && <p className="muted small">Open reviews of this file: {open.map((r) => <a key={r.id} href={`/reviews/${r.id}`} onClick={(e) => { e.preventDefault(); onClose(); navigate(`/reviews/${r.id}`); }}>#{r.number} {r.title}</a>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || scopes.length === 0}>{busy ? 'Sending…' : 'Send for review'}</button></div>
        </form>
      )}
    </Dialog>
  );
}

export const summary = (c: { added: number; changed: number; removed: number }) =>
  [c.added && `${c.added} added`, c.changed && `${c.changed} changed`, c.removed && `${c.removed} removed`].filter(Boolean).join(', ');

/** Parts of components that look like a list, a variant set or a slot but aren't marked: a warning, never a blocker. */
function Patterns({ ctl }: { ctl: EditorCtl }) {
  const list = suggestPatterns(ctl.store, ctl.store.nodes.values());
  if (!list.length) return null;
  return (
    <fieldset className="pattern-check">
      <legend>Possible patterns ({list.length})</legend>
      <p className="muted small">These look like patterns a CMS could use, but aren't marked. Mark them, or say they aren't patterns. You can send the review either way.</p>
      {list.slice(0, 6).map((s) => <PatternHint key={s.kind + s.ids.join()} ctl={ctl} s={s} />)}
      {list.length > 6 && <p className="muted small">and {list.length - 6} more: select a component to see its suggestions.</p>}
    </fieldset>
  );
}

/** The design checks, before sending: not a blocker, a nudge. */
function ChecksNote({ ctl, onOpen }: { ctl: EditorCtl; onOpen: () => void }) {
  const issues = ctl.checks();
  if (!issues.length) return <p className="small checks-note ok">✓ Design checks: nothing to look at.</p>;
  const serious = issues.filter((i) => i.serious).length;
  return (
    <p className={'small checks-note' + (serious ? ' serious' : '')}>
      Design checks: {issues.length} to look at{serious ? `, ${serious} about readability` : ''}.{' '}
      <button type="button" className="link" onClick={() => { ctl.setTab('checks'); onOpen(); }}>Open Checks</button>
      {' '}<span className="muted">You can send it anyway.</span>
    </p>
  );
}
