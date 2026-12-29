import { useEffect, useMemo, useState } from 'react';
import { api, canApprove, ChangedItem, DocJson, Person, ReviewDetail, ReviewSummary, Site, User } from '../api';
import { Box, Layout } from '../doc/layout';
import type { DNode } from '../doc/model';
import { canvasMeasurer, drawBoxes, ImageCache } from '../doc/render';
import type { DocStore } from '../doc/store';
import { bounds } from '../editor/controller';
import { publishApproved, saveApprovedThumbnail, storeOf } from '../editor/publish';
import { summary } from '../editor/ReviewDialog';
import { linkProps, navigate } from '../router';
import { Bell } from '../components/Bell';

const STATUS: Record<string, string> = { Open: 'Waiting for review', ChangesRequested: 'Changes requested', Approved: 'Approved', Withdrawn: 'Withdrawn' };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function Shell({ children, me }: { children: React.ReactNode; me?: User }) {
  return (
    <div className="dashboard">
      <header className="topbar">
        <a className="brand" {...linkProps('/')}><span className="logo" aria-hidden>◆</span> Atelier</a>
        <a className="button" {...linkProps('/reviews')}>All reviews</a>
        <div className="grow" />
        {me && <Bell me={me} />}
        <a className="button" {...linkProps('/')}>Back to files</a>
      </header>
      <main className="files">{children}</main>
    </div>
  );
}

export function useSites() {
  const [sites, setSites] = useState<Site[]>([]);
  useEffect(() => { api.sites().then(setSites, () => {}); }, []);
  const label = (part: string) => (part === 'shared' ? 'Shared design system' : sites.find((s) => s.key === part)?.name ?? part);
  return label;
}

/** Reviews you can see: waiting for you, yours, and the rest. */
export function Reviews({ me }: { me: User }) {
  const [list, setList] = useState<ReviewSummary[] | null>(null);
  const [error, setError] = useState('');
  const fileId = new URLSearchParams(location.search).get('file') ?? undefined;
  const [show, setShow] = useState<'open' | 'all'>('open');
  const label = useSites();
  useEffect(() => { api.reviews(fileId).then(setList, (e) => setError(e.message)); }, [fileId]);
  const open = (r: ReviewSummary) => r.status === 'Open' || r.status === 'ChangesRequested';
  const shown = (list ?? []).filter((r) => show === 'all' || open(r));
  const groups: [string, ReviewSummary[]][] = [
    ['Waiting for you', shown.filter((r) => r.waitingForMe)],
    ['Yours', shown.filter((r) => r.requestedById === me.id)],
    ['Others', shown.filter((r) => !r.waitingForMe && r.requestedById !== me.id)],
  ];
  return (
    <Shell me={me}>
      <div className="files-head">
        <h1>Reviews{fileId && list?.[0]?.fileName ? ` of ${list[0].fileName}` : ''}</h1>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button role="radio" aria-checked={show === 'open'} className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>Open</button>
          <button role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All</button>
        </div>
      </div>
      <p className="muted">Designers ask for reviews from the editor (“Ask for review”). Approved changes become the approved version: what viewers, the present view and Keystone see.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {list === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <p className="muted">No {show === 'open' ? 'open ' : ''}reviews.</p> : groups.filter(([, l]) => l.length).map(([title, l]) => (
        <section key={title}>
          <h2 className="small-head">{title}</h2>
          <ul className="review-list">
            {l.map((r) => (
              <li key={r.id}>
                <a {...linkProps(`/reviews/${r.id}`)} className="review-row">
                  <span className={'status-pill ' + r.status}>{STATUS[r.status]}</span>
                  <span className="grow"><strong>#{r.number} {r.title}</strong><br /><span className="muted small">{r.fileName} · {r.scopes.map(label).join(', ')} · {r.requestedBy} · {when(r.updatedUtc)}{r.comments ? ` · ${r.comments} comment${r.comments === 1 ? '' : 's'}` : ''}</span></span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Shell>
  );
}

/** One review: what changed (before and after, side by side), the conversation, and the decision. */
export function ReviewPage({ id, me }: { id: string; me: User }) {
  const [d, setD] = useState<ReviewDetail | null>(null);
  const [docs, setDocs] = useState<{ before: DocJson | null; after: DocJson; mergeError: string | null } | null>(null);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [note, setNote] = useState('');
  const [publish, setPublish] = useState(true);
  const [busy, setBusy] = useState('');
  const [sharing, setSharing] = useState(false);
  const [copied, setCopied] = useState(false);
  const label = useSites();
  const load = async () => {
    try {
      const detail = await api.review(id);
      setD(detail);
      document.title = `#${detail.summary.number} ${detail.summary.title} · Atelier`;
      setDocs(await api.reviewDocuments(id));
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => (docs?.before ? storeOf(docs.before) : null), [docs]);
  const after = useMemo(() => (docs ? storeOf(docs.after) : null), [docs]);

  if (error && !d) return <Shell me={me}><p className="error" role="alert">{error}</p></Shell>;
  if (!d) return <Shell me={me}><p className="muted">Loading…</p></Shell>;
  const r = d.summary;
  const act = async (what: string, f: () => Promise<unknown>) => {
    setBusy(what); setError('');
    try { await f(); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const approve = () => act('approve', async () => {
    await api.approveReview(id, note.trim());
    setNote('');
    if (publish) {
      const p = await publishApproved(r.fileId);
      setError('');
      alert(`Approved. Published library version ${p.version} (${p.components} components${p.sites ? `, ${p.sites} sites` : ''}) for Keystone.`);
    }
    void saveApprovedThumbnail(r.fileId).catch(() => {});
  });
  const items = d.changes.flatMap((c) => c.items.map((i) => ({ ...i, part: c.part })));
  const link = `${location.origin}/reviews/${id}`;

  return (
    <Shell me={me}>
      <div className="review-head">
        <span className={'status-pill ' + r.status}>{STATUS[r.status]}</span>
        <h1>#{r.number} {r.title}</h1>
      </div>
      <p className="muted">
        <a {...linkProps(`/files/${r.fileId}`)}>{r.fileName}</a> · {r.scopes.map(label).join(', ')} · asked by {r.requestedBy} on {when(r.createdUtc)}
        {r.status === 'Approved' ? ` · approved as version ${r.approvedNumber}` : ` · against approved version ${r.baseApproved}${d.approvedNow !== r.baseApproved ? ` (now ${d.approvedNow})` : ''}`}
      </p>
      {r.note && <p className="review-note">{r.note}</p>}
      <div className="row wrap">
        <span className="small">Reviewers: {d.reviewers.length ? d.reviewers.map((p) => p.name).join(', ') : <span className="muted">any approver with access</span>}</span>
        {(r.requestedById === me.id || canApprove(me)) && r.status !== 'Approved' && r.status !== 'Withdrawn' && <button onClick={() => setSharing(true)}>Share…</button>}
        <button onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }} title={link}>{copied ? 'Link copied' : 'Copy link'}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {docs?.mergeError && <p className="error" role="alert">{docs.mergeError}</p>}

      {(r.canDecide || r.canUpdate) && (
        <div className="decide">
          {r.canDecide && <>
            <label>Note (needed when asking for changes)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} /> Publish the library for Keystone after approving</label>
            <div className="row">
              <button className="primary" disabled={!!busy || !!docs?.mergeError} onClick={approve}>{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
              <button disabled={!!busy || !note.trim()} onClick={() => act('changes', () => api.requestChanges(id, note.trim()).then(() => setNote('')))}>Request changes</button>
            </div>
          </>}
          {r.canUpdate && <div className="row">
            <button disabled={!!busy} onClick={() => act('update', () => api.updateReview(id, note.trim() || 'Updated with the latest draft').then(() => setNote('')))} title="Send the draft as it is now (after making the asked-for changes)">{busy === 'update' ? 'Updating…' : 'Update with my latest draft'}</button>
            <button className="danger" disabled={!!busy} onClick={() => confirm('Withdraw this review? The draft keeps your changes.') && act('withdraw', () => api.withdrawReview(id))}>Withdraw</button>
          </div>}
          {!r.canDecide && r.status === 'Open' && r.requestedById === me.id && <p className="muted small">Waiting for an approver. Someone else has to approve your own changes.</p>}
        </div>
      )}

      <h2 className="small-head">What changes</h2>
      {r.status === 'Approved' ? <p className="muted">These changes are in approved version {r.approvedNumber}. <a href={`/files/${r.fileId}?version=approved`}>Open the approved version</a></p>
        : items.length === 0 ? <p className="muted">No differences from the approved version.</p> : !docs ? <p className="muted">Loading the versions…</p> : (
          <div className="compare-list">
            {d.changes.map((c) => (
              <section key={c.part}>
                <h3>{label(c.part)} <span className="muted small">{summary(c)}</span></h3>
                {c.items.map((i) => <Compare key={i.id} item={i} before={before} after={after} fileId={r.fileId} />)}
              </section>
            ))}
          </div>
        )}

      <h2 className="small-head">Conversation</h2>
      <ol className="timeline">
        {d.events.map((e, i) => (
          <li key={i} className={'ev ' + e.kind}>
            <span className="muted small">{when(e.utc)}</span> <strong>{e.by}</strong> {EVENT[e.kind] ?? e.kind}
            {e.text && <p>{e.text}</p>}
          </li>
        ))}
      </ol>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) void act('comment', () => api.commentReview(id, comment.trim()).then(() => setComment(''))); }}>
        <textarea className="grow" rows={2} aria-label="Comment" placeholder="Comment" value={comment} onChange={(e) => setComment(e.target.value)} />
        <button disabled={!comment.trim() || !!busy}>Comment</button>
      </form>
      {sharing && <ShareDialog review={r} onClose={() => setSharing(false)} onShared={() => { setSharing(false); void load(); }} />}
    </Shell>
  );
}

const EVENT: Record<string, string> = {
  requested: 'asked for a review', comment: 'commented', updated: 'updated it with the latest draft', approved: 'approved it',
  'changes-requested': 'asked for changes', withdrawn: 'withdrew it', reopened: 'reopened it',
};

function ShareDialog({ review, onClose, onShared }: { review: ReviewSummary; onClose: () => void; onShared: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [pick, setPick] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { api.people(review.fileId).then(setPeople, (e) => setError(e.message)); }, [review.fileId]);
  const list = people.filter((p) => p.id !== review.requestedById && !review.reviewerIds.includes(p.id));
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Share the review">
        <div className="dialog-head"><h2>Share the review</h2><button className="icon" aria-label="Close" onClick={onClose}>✕</button></div>
        <p className="muted small">They'll see it under “Waiting for you” in Reviews. Viewers can look and comment; approvers with access to {review.scopes.join(', ')} can approve.</p>
        <div className="people-pick">{list.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={pick.includes(p.id)} onChange={() => setPick(pick.includes(p.id) ? pick.filter((x) => x !== p.id) : [...pick, p.id])} /> {p.name} <span className="muted small">{p.role}</span></label>)}</div>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions"><button onClick={onClose}>Cancel</button><button className="primary" disabled={!pick.length} onClick={() => api.shareReview(review.id, pick).then(onShared, (e) => setError(e.message))}>Share</button></div>
      </div>
    </div>
  );
}

/** One changed thing: the approved and proposed versions side by side (a picture, or token values). */
export function Compare({ item, before, after, fileId, labels = ['Approved', 'Proposed'] }: { item: ChangedItem; before: DocStore | null; after: DocStore | null; fileId: string; labels?: [string, string] }) {
  const tokens = item.type === 'collection' || item.type === 'site';
  return (
    <div className="compare">
      <div className="compare-head">
        <span className={'chg ' + item.change}>{item.change}</span> <strong>{item.name}</strong>
        <span className="muted small"> {item.type}{item.page && item.page !== item.name ? ` · ${item.page}` : ''}</span>
        <div className="grow" />
        {item.change !== 'removed' && !tokens && labels[1] === 'Proposed' && <a className="small" href={`/files/${fileId}?node=${item.id}`} target="_blank" rel="noopener">Open in the draft</a>}
      </div>
      {tokens ? <TokenDiff id={item.id} before={before} after={after} /> : (
        <div className="compare-sides">
          <figure><figcaption className="muted small">{labels[0]}</figcaption>{item.change === 'added' ? <div className="empty-side muted small">Not there yet</div> : <Preview store={before} id={item.id} />}</figure>
          <figure><figcaption className="muted small">{labels[1]}</figcaption>{item.change === 'removed' ? <div className="empty-side muted small">Removed</div> : <Preview store={after} id={item.id} />}</figure>
        </div>
      )}
    </div>
  );
}

function boxesFor(store: DocStore, id: string): Box[] {
  const n = store.get(id);
  if (!n) return [];
  const L = new Layout(store, canvasMeasurer);
  if (n.type === 'page') return L.page(id).filter((b) => b.node.visible !== false);
  const page = store.pageOf(id);
  if (page) L.page(page.id);
  const b = L.boxes.get(id) ?? L.layer(id);
  return b ? [b] : [];
}

function Preview({ store, id }: { store: DocStore | null; id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  useEffect(() => {
    if (!store) { setNone(true); return; }
    let gone = false, made: string | null = null;
    const boxes = boxesFor(store, id);
    const b = bounds(boxes);
    if (!b) { setNone(true); return; }
    const images = new ImageCache(() => {});
    void images.ready(boxes).then(() => {
      const s = Math.min(1, 520 / b.w, 900 / b.h) * 2;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(b.w * s)); c.height = Math.max(1, Math.round(b.h * s));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#f4f4f5'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.scale(s, s); ctx.translate(-b.x, -b.y);
      drawBoxes(ctx, boxes, { images });
      c.toBlob((blob) => { if (blob && !gone) { made = URL.createObjectURL(blob); setUrl(made); } });
    });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [store, id]);
  if (none) return <div className="empty-side muted small">Nothing to show</div>;
  return url ? <img className="preview" src={url} alt="" /> : <div className="empty-side muted small">Drawing…</div>;
}

/** Token values that differ: a collection's variables, or a site's own values and modes. */
function TokenDiff({ id, before, after }: { id: string; before: DocStore | null; after: DocStore | null }) {
  const rows: { name: string; mode: string; from: string; to: string }[] = [];
  const b = before?.get(id), a = after?.get(id);
  const ref = a ?? b;
  if (!ref) return <p className="muted small">Not in either version.</p>;
  const store = after ?? before!;
  const fmt = (v: unknown) => (v === undefined ? '—' : String(v));
  const modeName = (collId: string | undefined, modeId: string) => store.get(collId)?.modeList?.find((m) => m.id === modeId)?.name ?? before?.get(collId)?.modeList?.find((m) => m.id === modeId)?.name ?? modeId;
  if (ref.type === 'collection') {
    const vars = new Map<string, [DNode | undefined, DNode | undefined]>();
    for (const v of before?.children(id) ?? []) vars.set(v.id, [v, undefined]);
    for (const v of after?.children(id) ?? []) vars.set(v.id, [vars.get(v.id)?.[0], v]);
    for (const [, [x, y]] of vars) {
      const modes = new Set([...Object.keys(x?.values ?? {}), ...Object.keys(y?.values ?? {})]);
      for (const m of modes) if (fmt(x?.values?.[m]) !== fmt(y?.values?.[m]) || (x?.name !== y?.name && m === [...modes][0]))
        rows.push({ name: y?.name ?? x?.name ?? '?', mode: modeName(id, m), from: fmt(x?.values?.[m]), to: fmt(y?.values?.[m]) });
    }
  } else {
    const vids = new Set([...Object.keys(b?.tokens ?? {}), ...Object.keys(a?.tokens ?? {})]);
    for (const vid of vids) {
      const v = store.get(vid) ?? before?.get(vid);
      const modes = new Set([...Object.keys(b?.tokens?.[vid] ?? {}), ...Object.keys(a?.tokens?.[vid] ?? {})]);
      for (const m of modes) if (fmt(b?.tokens?.[vid]?.[m]) !== fmt(a?.tokens?.[vid]?.[m]))
        rows.push({ name: v?.name ?? vid, mode: modeName(v?.parent, m), from: b?.tokens?.[vid]?.[m] === undefined ? 'shared value' : fmt(b.tokens[vid][m]), to: a?.tokens?.[vid]?.[m] === undefined ? 'shared value' : fmt(a.tokens[vid][m]) });
    }
    const cm = new Set([...Object.keys(b?.modes ?? {}), ...Object.keys(a?.modes ?? {})]);
    for (const c of cm) if (b?.modes?.[c] !== a?.modes?.[c])
      rows.push({ name: `${store.get(c)?.name ?? 'Collection'} mode`, mode: '', from: b?.modes?.[c] ? modeName(c, b.modes[c]) : 'first', to: a?.modes?.[c] ? modeName(c, a.modes[c]) : 'first' });
  }
  if (!rows.length) return <p className="muted small">{a && !b ? 'New.' : !a ? 'Removed.' : 'Renamed or reordered.'}</p>;
  const sw = (v: string) => (/^#[0-9a-f]{3,8}$/i.test(v) ? <span className="swatch" style={{ background: v }} /> : null);
  return (
    <table className="table token-diff">
      <thead><tr><th>Token</th><th>Mode</th><th>Approved</th><th>Proposed</th></tr></thead>
      <tbody>{rows.map((x, i) => <tr key={i}><td>{x.name}</td><td className="muted">{x.mode}</td><td>{sw(x.from)}{x.from}</td><td>{sw(x.to)}{x.to}</td></tr>)}</tbody>
    </table>
  );
}

export function goToReview(id: string) { navigate(`/reviews/${id}`); }
