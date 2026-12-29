// Linked libraries: components and tokens from other files' approved versions, copied in read-only and updated on request.
import { useEffect, useState } from 'react';
import { api, LibrarySource } from '../api';
import { Dialog } from '../pages/Users';
import type { EditorCtl } from './controller';

export function LibrariesDialog({ ctl, onClose }: { ctl: EditorCtl; onClose: () => void }) {
  const [sources, setSources] = useState<LibrarySource[] | null>(null);
  const [pick, setPick] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { void ctl.loadLinked(); api.librarySources(ctl.fileId).then(setSources, (e) => setError(e.message)); }, [ctl]);
  const linkedIds = new Set(ctl.linked.map((l) => l.fileId));
  const addable = (sources ?? []).filter((s) => !linkedIds.has(s.id));
  const can = ctl.canEdit && ctl.mayChange('shared');
  return (
    <Dialog title="Libraries" onClose={onClose}>
      <p className="muted small">
        Use components and variables from other files. This file gets a read-only copy of the other file's <strong>approved</strong> version
        (on a 📚 page); its instances and bindings use the copy. When the other file approves changes, <strong>Update</strong> brings them in
        here as draft changes to review like any other.
      </p>
      {ctl.linked.length === 0 ? <p className="muted">This file doesn't use any libraries yet.</p> : (
        <table className="table">
          <thead><tr><th>Library</th><th>Version here</th><th>Components</th><th /></tr></thead>
          <tbody>
            {ctl.linked.map((l) => {
              const newer = l.latest != null && l.latest > l.version;
              return (
                <tr key={l.fileId}>
                  <td>{l.canSee ? <a href={`/files/${l.fileId}`} target="_blank" rel="noreferrer">{l.name}</a> : <>{l.name} <span className="muted small">(you can't open it)</span></>}</td>
                  <td>{l.version}{newer && <span className="badge draft changed" title={`Approved version ${l.latest} is newer`}> {l.latest} available</span>}</td>
                  <td>{l.components}</td>
                  <td className="row-actions">
                    {can && l.canSee && <button className={newer ? 'primary' : ''} disabled={!!ctl.linking} onClick={() => void ctl.linkLibrary(l.fileId)}>{ctl.linking === l.fileId ? 'Updating…' : newer ? 'Update' : 'Copy again'}</button>}
                    {can && <button className="danger" onClick={() => confirm(`Take ${l.name} out of this file? Its copy is deleted; this works only when nothing here uses its components or variables.`) && void ctl.unlinkLibrary(l.fileId)}>Remove</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {can && (
        <form className="form library-add" onSubmit={(e) => { e.preventDefault(); if (pick) { void ctl.linkLibrary(pick).then(() => setPick('')); } }}>
          <label>Add a library
            <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={!sources}>
              <option value="">{sources === null ? 'Loading…' : addable.length ? 'Choose a file' : 'No other files with approved components'}</option>
              {addable.map((s) => <option key={s.id} value={s.id}>{s.name}{s.project ? ` (${s.project})` : ''} · {s.components} component{s.components === 1 ? '' : 's'} · approved v{s.approvedVersion}</option>)}
            </select>
          </label>
          <button className="primary" disabled={!pick || !!ctl.linking}>{ctl.linking && ctl.linking === pick ? 'Adding…' : 'Add'}</button>
        </form>
      )}
      {!can && ctl.canEdit && <p className="muted small">Libraries go into the shared design system, which you don't have access to.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted small">Only components placed straight on the other file's shared pages come across, with every variable collection. Pictures are copied into this file, so everyone who can see it sees them.</p>
      <div className="dialog-actions"><button onClick={onClose}>Close</button></div>
    </Dialog>
  );
}

/** Over the canvas when a library this file uses has a newer approved version. */
export function LibraryBanner({ ctl }: { ctl: EditorCtl }) {
  const ups = ctl.libraryUpdates;
  if (!ups.length || !ctl.canEdit || ctl.approvedView) return null;
  const one = ups.length === 1 ? ups[0] : null;
  return (
    <div className="library-banner" role="status">
      <span>📚 {one ? <><strong>{one.name}</strong> has a newer approved version ({one.latest}; this file has {one.version}).</> : <>{ups.length} libraries this file uses have newer approved versions.</>}</span>
      {one && ctl.mayChange('shared') ? <button className="primary small" disabled={!!ctl.linking} onClick={() => void ctl.linkLibrary(one.fileId)}>{ctl.linking ? 'Updating…' : 'Update components'}</button>
        : <button className="small" onClick={() => ctl.openLibraries()}>Review</button>}
    </div>
  );
}
