import { useEffect, useState } from 'react';
import { api, assetUrl, canEdit, DesignFile, Project, ReviewSummary, User } from '../api';
import { linkProps, navigate } from '../router';
import { PasswordDialog } from './Users';
import { TokensDialog } from './Tokens';
import { Bell } from '../components/Bell';
import { FigmaImportDialog } from '../editor/Figma';
import { WebsiteImportDialog } from '../editor/Website';
import { MoveDialog, ProjectDialog } from './Projects';

/** project: undefined for all files, "none" for files in no project, else a project's id. */
export function Dashboard({ me, onSignedOut, project }: { me: User; onSignedOut: () => void; project?: string }) {
  const [files, setFiles] = useState<DesignFile[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [password, setPassword] = useState(false);
  const [tokens, setTokens] = useState(false);
  const [figma, setFigma] = useState(false);
  const [website, setWebsite] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectDialog, setProjectDialog] = useState<'new' | 'edit' | null>(null);
  const [moving, setMoving] = useState<DesignFile | null>(null);
  const loadProjects = () => api.projects().then(setProjects, (e) => setError(e.message));
  const load = () => { api.files().then(setFiles, (e) => setError(e.message)); loadProjects(); };
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  useEffect(() => { load(); api.reviews().then(setReviews, () => {}); }, []);
  const current = project && project !== 'none' ? projects?.find((p) => p.id === project) : undefined;
  const missing = !!project && project !== 'none' && projects !== null && !current;
  const targetId = current?.id ?? null;
  useEffect(() => { document.title = (current ? current.name : project === 'none' ? 'No project' : 'Files') + ' · Atelier'; }, [current, project]);
  const editable = canEdit(me);
  const waiting = reviews.filter((r) => r.waitingForMe).length;

  const create = async () => {
    try { const f = await api.createFile('Untitled', targetId); navigate(`/files/${f.id}`); } catch (e) { setError((e as Error).message); }
  };
  const act = async (f: DesignFile, what: 'rename' | 'duplicate' | 'delete' | 'move') => {
    setMenu(null);
    if (what === 'move') { setMoving(f); return; }
    try {
      if (what === 'rename') { const name = prompt('Name', f.name); if (name?.trim()) await api.renameFile(f.id, name.trim()); }
      if (what === 'duplicate') await api.duplicateFile(f.id);
      if (what === 'delete' && confirm(`Delete "${f.name}"? This can't be undone.`)) await api.deleteFile(f.id);
      await load();
    } catch (e) { setError((e as Error).message); }
  };
  const inView = (files ?? []).filter((f) => project === undefined ? true : project === 'none' ? !f.projectId : f.projectId === project);
  const shown = inView.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase()));
  const projectOf = (f: DesignFile) => f.projectId ? projects?.find((p) => p.id === f.projectId) : undefined;
  const loose = (files ?? []).filter((f) => !f.projectId).length;
  const heading = current ? current.name : project === 'none' ? 'No project' : 'All files';

  return (
    <div className="dashboard" onClick={() => setMenu(null)}>
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◆</span> Atelier</div>
        <input className="search" type="search" placeholder="Search files" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search files" />
        <div className="grow" />
        <a className="button" {...linkProps('/reviews')}>Reviews{waiting ? <span className="count" title="Waiting for you">{waiting}</span> : null}</a>
        {me.role === 'Admin' && <a className="button" {...linkProps('/sites')}>Sites</a>}
        {me.role === 'Admin' && <a className="button" {...linkProps('/users')}>People</a>}
        {me.role === 'Admin' && <a className="button" {...linkProps('/fonts')}>Fonts</a>}
        {me.role === 'Admin' && <a className="button" {...linkProps('/notifications')}>Notifications</a>}
        <Bell me={me} />
        <button onClick={() => setTokens(true)}>Access tokens</button>
        <button onClick={() => setPassword(true)}>Password</button>
        <span className="avatar" style={{ background: me.color }} title={`${me.fullName || me.userName} (${me.role})`}>{initials(me)}</span>
        <button onClick={async () => { await api.logout(); onSignedOut(); }}>Sign out</button>
      </header>
      <div className="dash-body">
        <nav className="projects-nav" aria-label="Projects">
          <a className={'proj-link' + (project === undefined ? ' on' : '')} {...linkProps('/')}>All files <span className="muted small">{files?.length ?? ''}</span></a>
          <div className="proj-head"><span>Projects</span>{editable && <button className="icon" title="New project" aria-label="New project" onClick={() => setProjectDialog('new')}>＋</button>}</div>
          {(projects ?? []).map((p) => (
            <a key={p.id} className={'proj-link' + (project === p.id ? ' on' : '')} {...linkProps(`/projects/${p.id}`)} title={p.description || p.name}>
              <span className="proj-name">{p.private && <span aria-label="Private" title="Private: only its members and Admins see it">🔒 </span>}{p.name}</span>
              <span className="muted small">{p.files}</span>
            </a>
          ))}
          {projects?.length === 0 && <p className="muted small proj-empty">{editable ? 'Group files by client or product with ＋.' : 'No projects yet.'}</p>}
          <a className={'proj-link' + (project === 'none' ? ' on' : '')} {...linkProps('/projects/none')}>No project <span className="muted small">{files ? loose : ''}</span></a>
        </nav>
      <main className="files">
        <div className="files-head">
          <div>
            <h1>{heading}</h1>
            {current && (
              <p className="muted small proj-sub">
                {current.private ? `🔒 Private · ${current.members.length} member${current.members.length === 1 ? '' : 's'} and Admins` : 'Seen by everyone in Atelier'}
                {current.description ? ` · ${current.description}` : ''}
              </p>
            )}
          </div>
          <div className="row">
            {current?.canManage && <button onClick={() => setProjectDialog('edit')}>Project settings</button>}
            {editable && !missing && <><button onClick={() => setWebsite(true)}>Import a website</button><button onClick={() => setFigma(true)}>Import from Figma</button><button className="primary" onClick={create}>+ New design file</button></>}
          </div>
        </div>
        {!editable && <p className="muted">You see the approved version of each design. Reviews shared with you are under Reviews.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {missing ? <p className="muted">There's no such project, or it's private. <a {...linkProps('/')}>All files</a></p>
        : files === null ? <p className="muted">Loading…</p> : shown.length === 0 ? (
          <p className="muted">{inView.length ? 'No files match.' : current ? (editable ? 'No files in this project yet. Make one with “New design file”, or move files here from their ⋯ menu.' : 'No files in this project yet.') : editable ? 'No files yet. Make one with “New design file”.' : 'No files yet.'}</p>
        ) : (
          <ul className="file-grid">
            {shown.map((f) => (
              <li key={f.id} className="file-card">
                <a className="thumb" {...linkProps(`/files/${f.id}`)} aria-label={`Open ${f.name}`}>
                  {f.thumbnailId ? <img src={assetUrl(f.thumbnailId)} alt="" /> : <span className="thumb-empty" aria-hidden>◆</span>}
                </a>
                <div className="file-meta">
                  <a className="file-name" {...linkProps(`/files/${f.id}`)}>{f.name}</a>
                  {project === undefined && projectOf(f) && <a className="proj-chip small" {...linkProps(`/projects/${f.projectId}`)}>{projectOf(f)!.private ? '🔒 ' : ''}{projectOf(f)!.name}</a>}
                  <span className="muted small">Edited {ago(f.updatedUtc)}{f.updatedBy ? ` by ${f.updatedBy}` : ''}</span>
                </div>
                {(
                  <div className="file-menu" onClick={(e) => e.stopPropagation()}>
                    <button className="icon" aria-label={`Actions for ${f.name}`} aria-expanded={menu === f.id} onClick={() => setMenu(menu === f.id ? null : f.id)}>⋯</button>
                    {menu === f.id && (
                      <div className="menu" role="menu">
                        <button role="menuitem" onClick={() => { setMenu(null); navigate(`/files/${f.id}/history`); }}>History</button>
                        {editable && <button role="menuitem" onClick={() => act(f, 'rename')}>Rename</button>}
                        {editable && <button role="menuitem" onClick={() => act(f, 'move')}>Move to project…</button>}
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
      </div>
      {password && <PasswordDialog onClose={() => setPassword(false)} />}
      {tokens && <TokensDialog onClose={() => setTokens(false)} />}
      {website && <WebsiteImportDialog me={me} projectId={targetId} projectName={current?.name} onClose={() => { setWebsite(false); load(); }} />}
      {figma && <FigmaImportDialog projectId={targetId} projectName={current?.name} onClose={() => { setFigma(false); load(); }} />}
      {projectDialog && <ProjectDialog me={me} project={projectDialog === 'edit' ? current : undefined} onClose={() => setProjectDialog(null)}
        onSaved={(p) => { setProjectDialog(null); loadProjects(); if (projectDialog === 'new') navigate(`/projects/${p.id}`); }}
        onDeleted={() => { setProjectDialog(null); load(); navigate('/'); }} />}
      {moving && <MoveDialog fileName={moving.name} current={moving.projectId} projects={projects ?? []} onClose={() => setMoving(null)}
        onMove={async (to) => { await api.moveFile(moving.id, to); setMoving(null); load(); }} />}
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
