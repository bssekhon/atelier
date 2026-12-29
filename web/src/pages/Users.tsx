import { useEffect, useState } from 'react';
import { api, ROLES, Site, User } from '../api';
import { linkProps } from '../router';

export function Users({ me }: { me: User }) {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [sites, setSites] = useState<Site[]>([]);
  const [access, setAccess] = useState<User | null>(null);
  const load = () => api.users().then(setUsers, (e) => setError(e.message));
  useEffect(() => { load(); api.sites().then(setSites, () => {}); }, []);
  const run = async (f: () => Promise<unknown>) => { setError(''); try { await f(); await load(); } catch (e) { setError((e as Error).message); } };

  return (
    <div className="dashboard">
      <header className="topbar">
        <a className="brand" {...linkProps('/')}><span className="logo" aria-hidden>◆</span> Atelier</a>
        <div className="grow" />
        <a className="button" {...linkProps('/sites')}>Sites</a>
        <a className="button" {...linkProps('/')}>Back to files</a>
      </header>
      <main className="files">
        <div className="files-head"><h1>People</h1><button className="primary" onClick={() => setAdding(true)}>+ Add person</button></div>
        <ul className="muted roles-help">{ROLES.map((r) => <li key={r.role}><strong>{r.role}</strong>: {r.about}.</li>)}</ul>
        <p className="muted small">Designers' edits stay in the draft until an approver (or admin) approves their review. Site access limits what someone may design and approve: the shared design system (components and tokens every site uses) and particular sites.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <table className="table">
          <thead><tr><th>User name</th><th>Name</th><th>Email</th><th>Role</th><th>Site access</th><th>Status</th><th /></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td><span className="dot" style={{ background: u.color }} aria-hidden /> {u.userName}</td>
                <td>{u.fullName}</td>
                <td><button className="link-plain" aria-label={`Email of ${u.userName}`} onClick={() => { const e = prompt(`Email address for ${u.userName} (for notifications)`, u.email); if (e !== null) run(() => api.updateUser(u.id, { email: e.trim() })); }}>{u.email || <span className="muted">Add</span>}</button>{u.email && !u.emailNotifications && <span className="muted small"> (email off)</span>}</td>
                <td>
                  <select aria-label={`Role of ${u.userName}`} value={u.role} disabled={u.id === me.id} onChange={(e) => run(() => api.updateUser(u.id, { role: e.target.value }))}>
                    {ROLES.map((r) => <option key={r.role}>{r.role}</option>)}
                  </select>
                </td>
                <td>
                  {u.role === 'Admin' || u.role === 'Viewer' ? <span className="muted small">{u.role === 'Admin' ? 'Everything' : 'Sees approved designs'}</span>
                    : <button className="link-plain" onClick={() => setAccess(u)} aria-label={`Site access of ${u.userName}`}>{accessText(u.sites, sites)}</button>}
                </td>
                <td>{u.enabled ? 'Active' : 'Turned off'}</td>
                <td className="row-actions">
                  <button onClick={() => { const p = prompt(`New password for ${u.userName} (at least 10 characters)`); if (p) run(() => api.updateUser(u.id, { password: p })); }}>Set password</button>
                  {u.id !== me.id && <button onClick={() => run(() => api.updateUser(u.id, { enabled: !u.enabled }))}>{u.enabled ? 'Turn off' : 'Turn on'}</button>}
                  {u.id !== me.id && <button className="danger" onClick={() => confirm(`Remove ${u.userName}?`) && run(() => api.deleteUser(u.id))}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
      {adding && <AddUser sites={sites} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); load(); }} />}
      {access && <AccessDialog user={access} sites={sites} onClose={() => setAccess(null)} onSave={(list) => { setAccess(null); run(() => api.updateUser(access.id, { sites: list })); }} />}
    </div>
  );
}

export function accessText(list: string[], sites: Site[]) {
  if (list.includes('*')) return 'All sites';
  if (!list.length) return 'Nothing yet';
  return list.map((k) => (k === 'shared' ? 'Shared' : sites.find((s) => s.key === k)?.name ?? k)).join(', ');
}

/** What someone may design and approve: everything, or the shared design system and/or particular sites. */
function SiteAccess({ value, sites, onChange }: { value: string[]; sites: Site[]; onChange: (v: string[]) => void }) {
  const all = value.includes('*');
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value.filter((x) => x !== '*'), k]);
  return (
    <fieldset className="site-access">
      <legend>Site access</legend>
      <label className="check"><input type="checkbox" checked={all} onChange={(e) => onChange(e.target.checked ? ['*'] : [])} /> All sites and the shared design system</label>
      {!all && <>
        <label className="check"><input type="checkbox" checked={value.includes('shared')} onChange={() => toggle('shared')} /> Shared design system <span className="muted small">(components and tokens all sites use)</span></label>
        {sites.map((s) => <label key={s.key} className="check"><input type="checkbox" checked={value.includes(s.key)} onChange={() => toggle(s.key)} /> {s.name} <span className="muted small">{s.key}</span></label>)}
        {sites.length === 0 && <p className="muted small">No sites yet: add them on the Sites page.</p>}
      </>}
    </fieldset>
  );
}

function AccessDialog({ user, sites, onClose, onSave }: { user: User; sites: Site[]; onClose: () => void; onSave: (v: string[]) => void }) {
  const [v, setV] = useState(user.sites);
  return (
    <Dialog title={`Site access: ${user.fullName || user.userName}`} onClose={onClose}>
      <SiteAccess value={v} sites={sites} onChange={setV} />
      <p className="muted small">They can open every file, but change, send for review and approve only these parts.</p>
      <div className="dialog-actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => onSave(v)}>Save</button></div>
    </Dialog>
  );
}

function AddUser({ sites, onClose, onAdded }: { sites: Site[]; onClose: () => void; onAdded: () => void }) {
  const [u, setU] = useState({ userName: '', fullName: '', role: 'Designer', password: '', sites: ['*'] as string[], email: '' });
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.createUser(u); onAdded(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Dialog title="Add person" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label>User name<input autoFocus value={u.userName} onChange={(e) => setU({ ...u, userName: e.target.value })} /></label>
        <label>Full name<input value={u.fullName} onChange={(e) => setU({ ...u, fullName: e.target.value })} /></label>
        <label>Email <span className="muted small">(for notifications; optional)</span><input type="email" value={u.email} onChange={(e) => setU({ ...u, email: e.target.value })} /></label>
        <label>Role<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}>{ROLES.map((r) => <option key={r.role}>{r.role}</option>)}</select></label>
        {(u.role === 'Designer' || u.role === 'Approver') && <SiteAccess value={u.sites} sites={sites} onChange={(v) => setU({ ...u, sites: v })} />}
        <label>Password (at least 10 characters)<input type="password" autoComplete="new-password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary">Add</button></div>
      </form>
    </Dialog>
  );
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.changePassword(current, next); setDone(true); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Dialog title="Change password" onClose={onClose}>
      {done ? <><p>Your password is changed.</p><div className="dialog-actions"><button className="primary" onClick={onClose}>Done</button></div></> : (
        <form onSubmit={submit} className="form">
          <label>Current password<input type="password" autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
          <label>New password (at least 10 characters)<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary">Change</button></div>
        </form>
      )}
    </Dialog>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'dialog' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head"><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}
