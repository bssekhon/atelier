// Projects: groups of files. A private project and its files are seen only by its members and Admins.
import { useEffect, useState } from 'react';
import { api, Person, Project, User } from '../api';
import { Dialog } from './Users';

/** Making a project, or changing one (its name, description and who sees it). */
export function ProjectDialog({ me, project, onClose, onSaved, onDeleted }: {
  me: User; project?: Project; onClose: () => void; onSaved: (p: Project) => void; onDeleted?: () => void;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [priv, setPriv] = useState(project?.private ?? false);
  const [members, setMembers] = useState<string[]>(project?.members.map((m) => m.id) ?? []);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.people().then(setPeople, () => {}); }, []);
  const toggle = (id: string) => setMembers(members.includes(id) ? members.filter((x) => x !== id) : [...members, id]);
  // Admins see every project anyway; everyone else who makes or changes a private project stays in it.
  const others = people.filter((p) => p.role !== 'Admin' && p.id !== me.id);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { name: name.trim(), description: description.trim(), private: priv, memberIds: priv ? members : [] };
      onSaved(project ? await api.updateProject(project.id, body) : await api.createProject(body));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!project || !confirm(`Delete the project "${project.name}"? Its ${project.files} file(s) stay, outside any project, and everyone will see them.`)) return;
    try { await api.deleteProject(project.id); onDeleted?.(); } catch (err) { setError((err as Error).message); }
  };

  return (
    <Dialog title={project ? 'Project settings' : 'New project'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label>Name<input value={name} required maxLength={200} autoFocus onChange={(e) => setName(e.target.value)} placeholder="Client, product or website" /></label>
        <label>Description <span className="muted small">(optional)</span><textarea rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <fieldset className="project-access">
          <legend>Who sees it</legend>
          <label className="check"><input type="radio" name="access" checked={!priv} onChange={() => setPriv(false)} /> Everyone in Atelier</label>
          <label className="check"><input type="radio" name="access" checked={priv} onChange={() => setPriv(true)} /> Only its members (and Admins)</label>
          {priv && (
            <>
              <p className="muted small">Others won't see the project, its files or their reviews, and shared channels aren't told about them. Roles and site access still decide what members can do.{me.role !== 'Admin' && ' You stay a member.'}</p>
              {others.length === 0 ? <p className="muted small">No one else to add yet.</p> : (
                <div className="people-pick">
                  {others.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={members.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name} <span className="muted small">{p.role}</span></label>)}
                </div>
              )}
            </>
          )}
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {project && <button type="button" className="danger" onClick={remove}>Delete project</button>}
          <div className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !name.trim()}>{project ? 'Save' : 'Create project'}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Moving a file into a project, another one, or out of all of them. */
export function MoveDialog({ fileName, current, projects, onClose, onMove }: {
  fileName: string; current: string | null | undefined; projects: Project[]; onClose: () => void; onMove: (projectId: string | null) => Promise<void>;
}) {
  const [to, setTo] = useState<string>(current ?? '');
  const [error, setError] = useState('');
  const target = projects.find((p) => p.id === to);
  return (
    <Dialog title="Move to project" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); try { await onMove(to || null); } catch (err) { setError((err as Error).message); } }}>
        <label>Move “{fileName}” to
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.private ? '🔒 ' : ''}{p.name}</option>)}
          </select>
        </label>
        <p className="muted small">
          {target?.private ? `Only ${target.name}'s members and Admins will see this file.` : target ? 'Everyone in Atelier will still see this file.' : 'Files in no project are seen by everyone in Atelier.'}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={(to || null) === (current ?? null)}>Move</button></div>
      </form>
    </Dialog>
  );
}
