import { useEffect, useState } from 'react';
import { api, assetUrl, canEdit, DesignFile, ReviewSummary, User } from '../api';
import { linkProps, navigate } from '../router';
import { PasswordDialog } from './Users';
import { TokensDialog } from './Tokens';
import { Bell } from '../components/Bell';
import { FigmaImportDialog } from '../editor/Figma';

export function Dashboard({ me, onSignedOut }: { me: User; onSignedOut: () => void }) {
  const [files, setFiles] = useState<DesignFile[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [password, setPassword] = useState(false);
  const [tokens, setTokens] = useState(false);
  const [figma, setFigma] = useState(false);
  const load = () => api.files().then(setFiles, (e) => setError(e.message));
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  useEffect(() => { load(); api.reviews().then(setReviews, () => {}); }, []);
  const editable = canEdit(me);
  const waiting = reviews.filter((r) => r.waitingForMe).length;

  const create = async () => {
    try { const f = await api.createFile('Untitled'); navigate(`/files/${f.id}`); } catch (e) { setError((e as Error).message); }
  };
  const act = async (f: DesignFile, what: 'rename' | 'duplicate' | 'delete') => {
    setMenu(null);
    try {
      if (what === 'rename') { const name = prompt('Name', f.name); if (name?.trim()) await api.renameFile(f.id, name.trim()); }
      if (what === 'duplicate') await api.duplicateFile(f.id);
      if (what === 'delete' && confirm(`Delete "${f.name}"? This can't be undone.`)) await api.deleteFile(f.id);
      await load();
    } catch (e) { setError((e as Error).message); }
  };
  const shown = (files ?? []).filter((f) => f.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="dashboard" onClick={() => setMenu(null)}>
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◆</span> Atelier</div>
        <input className="search" type="search" placeholder="Search files" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search files" />
        <div className="grow" />
        <a className="button" {...linkProps('/reviews')}>Reviews{waiting ? <span className="count" title="Waiting for you">{waiting}</span> : null}</a>
        {me.role === 'Admin' && <a className="button" {...linkProps('/sites')}>Sites</a>}
        {me.role === 'Admin' && <a className="button" {...linkProps('/users')}>People</a>}
        {me.role === 'Admin' && <a className="button" {...linkProps('/notifications')}>Notifications</a>}
        <Bell me={me} />
        <button onClick={() => setTokens(true)}>Access tokens</button>
        <button onClick={() => setPassword(true)}>Password</button>
        <span className="avatar" style={{ background: me.color }} title={`${me.fullName || me.userName} (${me.role})`}>{initials(me)}</span>
        <button onClick={async () => { await api.logout(); onSignedOut(); }}>Sign out</button>
      </header>
      <main className="files">
        <div className="files-head">
          <h1>Files</h1>
          {editable && <div className="row"><button onClick={() => setFigma(true)}>Import from Figma</button><button className="primary" onClick={create}>+ New design file</button></div>}
        </div>
        {!editable && <p className="muted">You see the approved version of each design. Reviews shared with you are under Reviews.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {files === null ? <p className="muted">Loading…</p> : shown.length === 0 ? (
          <p className="muted">{files.length ? 'No files match.' : editable ? 'No files yet. Make one with “New design file”.' : 'No files yet.'}</p>
        ) : (
          <ul className="file-grid">
            {shown.map((f) => (
              <li key={f.id} className="file-card">
                <a className="thumb" {...linkProps(`/files/${f.id}`)} aria-label={`Open ${f.name}`}>
                  {f.thumbnailId ? <img src={assetUrl(f.thumbnailId)} alt="" /> : <span className="thumb-empty" aria-hidden>◆</span>}
                </a>
                <div className="file-meta">
                  <a className="file-name" {...linkProps(`/files/${f.id}`)}>{f.name}</a>
                  <span className="muted small">Edited {ago(f.updatedUtc)}{f.updatedBy ? ` by ${f.updatedBy}` : ''}</span>
                </div>
                {(
                  <div className="file-menu" onClick={(e) => e.stopPropagation()}>
                    <button className="icon" aria-label={`Actions for ${f.name}`} aria-expanded={menu === f.id} onClick={() => setMenu(menu === f.id ? null : f.id)}>⋯</button>
                    {menu === f.id && (
                      <div className="menu" role="menu">
                        <button role="menuitem" onClick={() => { setMenu(null); navigate(`/files/${f.id}/history`); }}>History</button>
                        {editable && <button role="menuitem" onClick={() => act(f, 'rename')}>Rename</button>}
                        {editable && <button role="menuitem" onClick={() => act(f, 'duplicate')}>Duplicate</button>}
                        {me.role === 'Admin' && <button role="menuitem" className="danger" onClick={() => act(f, 'delete')}>Delete</button>}
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
      {password && <PasswordDialog onClose={() => setPassword(false)} />}
      {tokens && <TokensDialog onClose={() => setTokens(false)} />}
      {figma && <FigmaImportDialog onClose={() => { setFigma(false); load(); }} />}
    </div>
  );
}

export const initials = (u: { fullName?: string; userName?: string; name?: string }) =>
  ((u.fullName || u.name || u.userName || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2) || '?').toUpperCase();

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
