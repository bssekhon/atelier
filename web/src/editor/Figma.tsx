// Figma: importing a Figma file into a new Atelier file, and updating it later from its source. The token is sent to the
// Atelier server for that one request (which reads Figma with it) and is never saved.
import { useState } from 'react';
import { api, FigmaImportResult, FigmaUpdateResult } from '../api';
import { Dialog } from '../pages/Users';
import { navigate } from '../router';
import type { EditorCtl } from './controller';

/** Where a file came from: the root's "figma" (set by an import). */
export interface FigmaSource { fileKey: string; url: string; name: string; version: string; lastModified: string; importedUtc: string; importedBy: string }

export const figmaNodeUrl = (fileKey: string, figmaId: string) =>
  `https://www.figma.com/design/${fileKey}/?node-id=${encodeURIComponent(figmaId.replace(/-bg$/, '').replace(/:/g, '-'))}`;

const TokenHelp = () => (
  <p className="muted small">
    Use a Figma personal access token that can read file content. It's used for this request only and isn't saved.
  </p>
);

/** A variables file saved by the "Atelier: export variables" plugin (or Figma's own variables answer). */
export interface VariablesFile { format?: string; fileName?: string; fileKey?: string | null; exportedUtc?: string; meta: { variableCollections: Record<string, unknown>; variables: Record<string, unknown> } }

export function readVariablesFile(text: string): VariablesFile {
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new Error("That isn't a variables file (it isn't JSON)."); }
  const v = body as VariablesFile;
  if (!v || typeof v !== 'object' || (v.format !== undefined && v.format !== 'atelier-figma-variables')) throw new Error("That isn't a variables file from the Atelier plugin for Figma.");
  if (!v.meta || typeof v.meta.variableCollections !== 'object' || typeof v.meta.variables !== 'object' || !v.meta.variables) throw new Error('That variables file has no variables in it.');
  return v;
}

/** Optional: variables exported in Figma with the plugin (Figma's API only shares them with Enterprise seats). */
function VariablesField({ value, onChange, update }: { value: VariablesFile | null; onChange: (v: VariablesFile | null) => void; update?: boolean }) {
  const [error, setError] = useState('');
  const [paste, setPaste] = useState('');
  const take = (text: string) => {
    setError('');
    try { onChange(readVariablesFile(text)); setPaste(''); }
    catch (e) { onChange(null); setError((e as Error).message); }
  };
  const count = value ? Object.keys(value.meta.variables).length : 0;
  return (
    <fieldset className="figma-vars">
      <legend>Variables file <span className="muted small">(optional)</span></legend>
      <p className="muted small">
        Figma only shares variables through its API with Enterprise seats. On other plans, run the Atelier plugin in the Figma
        desktop app (Export variables) and add the file it saves.{' '}
        <a href="/api/figma/plugin.zip" download>Get the plugin</a> (unzip it, then in Figma: Plugins → Development → Import plugin from manifest).
        {update && ' Without a file, the variables already in this file stay as they are.'}
      </p>
      {value ? (
        <p className="small figma-vars-picked">
          {count} variable{count === 1 ? '' : 's'} in {Object.keys(value.meta.variableCollections).length} collection(s)
          {value.fileName ? <> from <strong>{value.fileName}</strong></> : null}
          {value.exportedUtc ? <>, exported {new Date(value.exportedUtc).toLocaleString()}</> : null}.{' '}
          <button type="button" className="link" onClick={() => onChange(null)}>Remove</button>
        </p>
      ) : (
        <>
          <input type="file" accept=".json,application/json" aria-label="Variables file"
            onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) take(await f.text()); }} />
          <details>
            <summary className="small">Or paste what the plugin copied</summary>
            <textarea rows={3} value={paste} aria-label="Paste variables" onChange={(e) => setPaste(e.target.value)} />
            <button type="button" disabled={!paste.trim()} onClick={() => take(paste)}>Use it</button>
          </details>
        </>
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </fieldset>
  );
}

function Warnings({ list }: { list: string[] }) {
  if (!list.length) return null;
  return <ul className="warn figma-warnings">{list.map((w) => <li key={w}>{w}</li>)}</ul>;
}

export function FigmaImportDialog({ onClose, projectId, projectName }: { onClose: () => void; projectId?: string | null; projectName?: string }) {
  const [link, setLink] = useState('');
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [vars, setVars] = useState<VariablesFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<FigmaImportResult | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setDone(await api.importFigma(link.trim(), token.trim(), name.trim() || undefined, vars ?? undefined, projectId)); setToken(''); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  if (done) return (
    <Dialog title="Imported from Figma" onClose={onClose}>
      <p><strong>{done.file.name}</strong>: {done.layers} layers, {done.images} pictures, {done.variables} variables. It's a draft: ask for a review when it's ready to approve.</p>
      <Warnings list={done.warnings} />
      <div className="dialog-actions"><button onClick={onClose}>Close</button><button className="primary" onClick={() => navigate(`/files/${done.file.id}`)}>Open the file</button></div>
    </Dialog>
  );
  return (
    <Dialog title="Import from Figma" onClose={onClose}>
      <form className="form" onSubmit={go}>
        <p className="muted small">Makes a new Atelier file{projectName ? <> in <strong>{projectName}</strong></> : null} from a Figma file. The Figma file isn't changed; the new file links back to it and can be updated from it later.</p>
        <label>Figma file link<input value={link} required placeholder="https://www.figma.com/design/…" onChange={(e) => setLink(e.target.value)} /></label>
        <label>Personal access token<input type="password" autoComplete="off" value={token} required onChange={(e) => setToken(e.target.value)} /></label>
        <TokenHelp />
        <label>Name <span className="muted small">(optional: the Figma file's name)</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <VariablesField value={vars} onChange={setVars} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Importing… (large files take a while)' : 'Import'}</button></div>
      </form>
    </Dialog>
  );
}

export function FigmaUpdateDialog({ ctl, source, onClose }: { ctl: EditorCtl; source: FigmaSource; onClose: () => void }) {
  const [token, setToken] = useState('');
  const [vars, setVars] = useState<VariablesFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<FigmaUpdateResult | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await ctl.saved(); setDone(await api.updateFromFigma(ctl.fileId, token.trim(), vars ?? undefined)); setToken(''); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  if (done) return (
    <Dialog title="Updated from Figma" onClose={onClose}>
      <p>{done.created} new, {done.updated} changed, {done.moved} moved, {done.deleted} removed{done.images ? `, ${done.images} new pictures` : ''}. The changes are in the draft (undo isn't available for them: use History to go back to an approved version).</p>
      {done.ownRemoved > 0 && <p className="warn">{done.ownRemoved} layer(s) added in Atelier were inside Figma layers that are gone, so they went too.</p>}
      <Warnings list={done.warnings} />
      <div className="dialog-actions"><button className="primary" onClick={onClose}>Close</button></div>
    </Dialog>
  );
  return (
    <Dialog title="Update from Figma" onClose={onClose}>
      <form className="form" onSubmit={go}>
        <p className="muted small">
          Reads <a href={source.url} target="_blank" rel="noreferrer">{source.name}</a> again (imported {new Date(source.importedUtc).toLocaleString()} by {source.importedBy})
          and makes this file's Figma layers match it. Layers added in Atelier stay, and so do content fields, lists, slots and
          variant sets marked here. Changes made in Atelier to Figma layers are replaced by Figma's.
        </p>
        <label>Personal access token<input type="password" autoComplete="off" value={token} required onChange={(e) => setToken(e.target.value)} /></label>
        <TokenHelp />
        <VariablesField value={vars} onChange={setVars} update />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !ctl.canEdit}>{busy ? 'Updating…' : 'Update'}</button></div>
      </form>
    </Dialog>
  );
}
