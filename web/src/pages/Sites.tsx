import { useEffect, useState } from 'react';
import { api, Site } from '../api';
import { linkProps } from '../router';
import { Dialog } from './Users';

/** The sites of a multi-site implementation. Files add sites; each site gets its own pages and token values. */
export function Sites() {
  const [sites, setSites] = useState<Site[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Site | 'new' | null>(null);
  const load = () => api.sites().then(setSites, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const run = async (f: () => Promise<unknown>) => { setError(''); try { await f(); await load(); } catch (e) { setError((e as Error).message); } };

  return (
    <div className="dashboard">
      <header className="topbar">
        <a className="brand" {...linkProps('/')}><span className="logo" aria-hidden>◆</span> Atelier</a>
        <div className="grow" />
        <a className="button" {...linkProps('/users')}>People</a>
        <a className="button" {...linkProps('/')}>Back to files</a>
      </header>
      <main className="files">
        <div className="files-head"><h1>Sites</h1><button className="primary" onClick={() => setEditing('new')}>+ Add site</button></div>
        <p className="muted">Like Keystone's site definitions: one shared design system (components and tokens) and several sites. In a file, add a site from the Pages panel (⊕): the site gets its own pages and can override token values and choose its own modes. Give designers and approvers access to particular sites on the People page.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {sites.length === 0 ? <p className="muted">No sites yet.</p> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Key</th><th>Description</th><th /></tr></thead>
            <tbody>
              {sites.map((s) => (
                <tr key={s.key}>
                  <td>{s.name}</td><td><code>{s.key}</code></td><td className="muted">{s.description}</td>
                  <td className="row-actions">
                    <button onClick={() => setEditing(s)}>Edit</button>
                    <button className="danger" onClick={() => confirm(`Remove the site ${s.name}? Files keep their pages for it, shown under its key, until someone removes them.`) && run(() => api.deleteSite(s.key))}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
      {editing && <SiteDialog site={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSave={(v) => { setEditing(null); run(() => (editing === 'new' ? api.createSite(v) : api.updateSite(v.key, v))); }} />}
    </div>
  );
}

function SiteDialog({ site, onClose, onSave }: { site: Site | null; onClose: () => void; onSave: (s: Site) => void }) {
  const [v, setV] = useState<Site>(site ?? { key: '', name: '', description: '' });
  const keyFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return (
    <Dialog title={site ? `Edit ${site.name}` : 'Add site'} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
        <label>Name<input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value, key: site ? v.key : keyFrom(e.target.value) })} /></label>
        <label>Key <span className="muted small">(lower-case letters, digits and dashes; can't change later; use the Keystone site's name to match them)</span>
          <input value={v.key} disabled={!!site} onChange={(e) => setV({ ...v, key: e.target.value })} /></label>
        <label>Description<input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
        <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary">{site ? 'Save' : 'Add'}</button></div>
      </form>
    </Dialog>
  );
}
