import { useEffect, useMemo, useState } from 'react';
import { api, canApprove, canWorkOn, DocJson, PartChanges, User, VersionInfo } from '../api';
import { storeOf } from '../editor/publish';
import { summary } from '../editor/ReviewDialog';
import { linkProps } from '../router';
import { Compare, Shell, useSites } from './Reviews';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Every approved version of a file: what each changed, a read-only look, and restoring one. */
export function History({ fileId, me }: { fileId: string; me: User }) {
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [pick, setPick] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ number: number; previous?: number | null; current: number; changes: PartChanges[] } | null>(null);
  const [docs, setDocs] = useState<{ before: DocJson | null; after: DocJson } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  const label = useSites();
  const load = async () => {
    try {
      const [v, f] = await Promise.all([api.versions(fileId), api.file(fileId)]);
      setVersions(v); setFileName(f.name); document.title = `History · ${f.name} · Atelier`;
      setPick((p) => p ?? v[0]?.number ?? null);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, [fileId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pick === null) return;
    setDetail(null); setDocs(null);
    void api.version(fileId, pick).then(async (d) => {
      setDetail(d);
      const [after, before] = await Promise.all([api.document(fileId, 'approved', pick), d.previous != null ? api.document(fileId, 'approved', d.previous) : Promise.resolve(null)]);
      setDocs({ before, after });
    }, (e) => setError(e.message));
  }, [fileId, pick]);
  const before = useMemo(() => (docs?.before ? storeOf(docs.before) : null), [docs]);
  const after = useMemo(() => (docs ? storeOf(docs.after) : null), [docs]);
  const v = versions?.find((x) => x.number === pick);

  return (
    <Shell me={me}>
      <div className="files-head"><h1>History of <a {...linkProps(`/files/${fileId}`)}>{fileName || '…'}</a></h1></div>
      <p className="muted">Every approved version is kept. Look at one read-only, see what it changed, or bring it back as a new approved version (the whole file, or just some sites).</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!versions ? <p className="muted">Loading…</p> : (
        <div className="history">
          <ol className="version-list" aria-label="Approved versions">
            {versions.map((x, i) => (
              <li key={x.number}>
                <button className={'version-row' + (x.number === pick ? ' on' : '')} onClick={() => setPick(x.number)} aria-current={x.number === pick}>
                  <strong>Version {x.number}</strong>{i === 0 && <span className="status-pill Approved">Current</span>}
                  <span className="small">{x.restoredFrom != null ? `Restored version ${x.restoredFrom}` : x.review ? `#${x.review.number} ${x.review.title}` : x.number === 0 ? 'File created' : x.note || 'Approved'}</span>
                  <span className="muted small">{x.approvedBy} · {when(x.approvedUtc)}{x.parts.length ? ` · ${x.parts.map(label).join(', ')}` : ''}</span>
                </button>
              </li>
            ))}
          </ol>
          <section className="version-detail">
            {v && <>
              <h2>Version {v.number}</h2>
              <p className="muted">
                {v.restoredFrom != null ? `Brings back version ${v.restoredFrom}` : v.review ? <>Approved from <a {...linkProps(`/reviews/${v.reviewId}`)}>review #{v.review.number} {v.review.title}</a> by {v.review.requestedBy}</> : v.number === 0 ? 'The file as it was created' : 'Approved'}
                {' '}· {v.approvedBy} · {when(v.approvedUtc)}
              </p>
              {v.note && <p className="review-note">{v.note}</p>}
              <div className="row wrap">
                <a className="button" href={`/files/${fileId}?n=${v.number}`} target="_blank" rel="noopener">Open read-only</a>
                <a className="button" href={`/present/${fileId}?n=${v.number}`} target="_blank" rel="noopener">▶ Present</a>
                {canApprove(me) && detail && v.number !== detail.current && <button className="primary" onClick={() => setRestoring(true)}>Restore…</button>}
              </div>
              <h3 className="small-head">Changes from {detail?.previous != null ? `version ${detail.previous}` : 'an empty file'}</h3>
              {!detail ? <p className="muted">Loading…</p> : detail.changes.length === 0 ? <p className="muted">No changes.</p> : !docs ? <p className="muted">Loading the versions…</p> : (
                <div className="compare-list">
                  {detail.changes.map((c) => (
                    <section key={c.part}>
                      <h3>{label(c.part)} <span className="muted small">{summary(c)}</span></h3>
                      {c.items.map((i) => <Compare key={i.id} item={i} before={before} after={after} fileId={fileId} labels={[detail.previous != null ? `Version ${detail.previous}` : 'Before', `Version ${detail.number}`]} />)}
                    </section>
                  ))}
                </div>
              )}
            </>}
          </section>
        </div>
      )}
      {restoring && v && detail && <RestoreDialog fileId={fileId} me={me} version={v} current={detail.current} onClose={() => setRestoring(false)}
        onDone={async (n) => { setRestoring(false); await load(); setPick(n); }} />}
    </Shell>
  );
}

function RestoreDialog({ fileId, me, version, current, onClose, onDone }: { fileId: string; me: User; version: VersionInfo; current: number; onClose: () => void; onDone: (n: number) => void }) {
  const [parts, setParts] = useState<{ part: string; count: number }[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = useSites();
  // What differs between the version and the current approved one, per part.
  useEffect(() => {
    void Promise.all([api.document(fileId, 'approved', version.number), api.document(fileId, 'approved', current)]).then(([a, b]) => {
      const diff = partsDiff(b, a);
      setParts(diff);
      setChosen(diff.map((d) => d.part).filter((p) => canWorkOn(me, p)));
    }, (e) => setError(e.message));
  }, [fileId, version.number, current, me]);
  const go = async () => {
    setBusy(true); setError('');
    try { const r = await api.restoreVersion(fileId, version.number, { parts: chosen, note: note.trim(), resetDraft: reset }); onDone(r.number); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-modal="true" aria-label={`Restore version ${version.number}`}>
        <div className="dialog-head"><h2>Restore version {version.number}</h2><button className="icon" aria-label="Close" onClick={onClose}>✕</button></div>
        <div className="form">
          <p className="muted small">This makes a new approved version ({current + 1}) with the parts you pick as they were in version {version.number}. Nothing is lost: version {current} stays in the history. Viewers, the present view and the published library (after you publish) follow the approved version.</p>
          {!parts ? <p className="muted">Comparing…</p> : parts.length === 0 ? <p>Version {version.number} is the same as the current approved version.</p> : (
            <fieldset><legend>Parts to restore</legend>
              {parts.map((p) => (
                <label key={p.part} className="check">
                  <input type="checkbox" disabled={!canWorkOn(me, p.part)} checked={chosen.includes(p.part)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.part] : chosen.filter((x) => x !== p.part))} />
                  <strong>{label(p.part)}</strong> <span className="muted small">{p.count} difference{p.count === 1 ? '' : 's'}{canWorkOn(me, p.part) ? '' : ' · no access'}</span>
                </label>
              ))}
            </fieldset>
          )}
          <label>Why <span className="muted small">(shown in the history and the notification)</span><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Restored version ${version.number}`} /></label>
          <label className="check"><input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} /> Also put the draft back the same way for these parts</label>
          {reset && <p className="small warn">Draft changes in these parts that aren't in version {version.number} are removed for everyone, including work nobody has sent for review yet.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !chosen.length} onClick={() => void go()}>{busy ? 'Restoring…' : `Restore as version ${current + 1}`}</button></div>
        </div>
      </div>
    </div>
  );
}

/** Which parts differ between two documents, and by how many nodes (the same parts as the server's). */
function partsDiff(a: DocJson, b: DocJson) {
  const sa = storeOf(a), sb = storeOf(b);
  const partOf = (s: ReturnType<typeof storeOf>, id: string) => {
    for (let n = s.get(id); n; n = s.get(n.parent)) {
      if (n.type === 'site') return n.siteKey || 'shared';
      if (n.type === 'page') return n.site || 'shared';
    }
    return 'shared';
  };
  const count = new Map<string, number>();
  const ids = new Set([...sa.nodes.keys(), ...sb.nodes.keys()]);
  for (const id of ids) {
    const x = sa.get(id), y = sb.get(id);
    if (stable(x) === stable(y)) continue;
    const parts = new Set<string>();
    if (x) parts.add(partOf(sa, id));
    if (y) parts.add(partOf(sb, id));
    for (const p of parts) count.set(p, (count.get(p) ?? 0) + 1);
  }
  return [...count].map(([part, n]) => ({ part, count: n })).sort((a, b) => (a.part === 'shared' ? -1 : b.part === 'shared' ? 1 : a.part.localeCompare(b.part)));
}

const stable = (v: unknown): string => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`) : JSON.stringify(v) ?? 'null');
