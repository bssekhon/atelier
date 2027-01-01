// Importing a live website into a new file: the server opens its pages in a headless browser at desktop, tablet and
// mobile widths and turns them into a draft (responsive frames, components, variables and pictures).
import { useEffect, useState } from 'react';
import { api, User, WebsiteImportResult } from '../api';
import { Dialog } from '../pages/Users';
import { navigate } from '../router';

export function WebsiteImportDialog({ me, onClose, projectId, projectName }: { me: User; onClose: () => void; projectId?: string | null; projectName?: string }) {
  const [url, setUrl] = useState('');
  const [pages, setPages] = useState(5);
  const [name, setName] = useState('');
  const [fonts, setFonts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<WebsiteImportResult | null>(null);
  const [status, setStatus] = useState<{ enabled: boolean; browser: boolean; maxPages: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => { api.websiteStatus().then(setStatus).catch(() => setStatus(null)); }, []);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => { clearInterval(t); setElapsed(0); };
  }, [busy]);
  const max = status?.maxPages ?? 10;

  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setDone(await api.importWebsite(url.trim(), pages, name.trim() || undefined, fonts, projectId)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  if (done) return (
    <Dialog title="Imported from the website" onClose={onClose}>
      <p>
        <strong>{done.file.name}</strong>: {done.pages} page{done.pages === 1 ? '' : 's'}, {done.layers} layers, {done.components} components,
        {' '}{done.variables} variables, {done.images} pictures{done.fonts ? `, ${done.fonts} brand fonts` : ''}.
        Each page is a responsive frame with its tablet and mobile layouts. It's a draft: ask for a review when it's ready to approve.
      </p>
      <details className="small"><summary>Pages</summary><ul>{done.pageUrls.map((u) => <li key={u}>{u}</li>)}</ul></details>
      {done.warnings.length > 0 && <ul className="warn import-warnings">{done.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <div className="dialog-actions"><button onClick={onClose}>Close</button><button className="primary" onClick={() => navigate(`/files/${done.file.id}`)}>Open the file</button></div>
    </Dialog>
  );

  const unavailable = status && (!status.enabled ? 'Importing websites is turned off on this server.'
    : !status.browser ? 'Importing websites needs Chrome, Edge or Chromium on the Atelier server (or Atelier:Website:BrowserPath set to one).' : null);
  return (
    <Dialog title="Import a website" onClose={onClose}>
      <form className="form" onSubmit={go}>
        <p className="muted small">
          Makes a new Atelier file{projectName ? <> in <strong>{projectName}</strong></> : null} from a live site to start a project from: each page at
          desktop, tablet and mobile widths, with the colours, text sizes and spacing it uses as variables, and headers, footers and repeated
          cards as components. The site isn't changed. Only public addresses can be imported, and pages behind a sign-in come out as the sign-in page.
        </p>
        {unavailable && <p className="error" role="alert">{unavailable}</p>}
        <label>Website address<input value={url} required placeholder="https://www.example.com" inputMode="url" autoComplete="url" onChange={(e) => setUrl(e.target.value)} /></label>
        <label>Pages <span className="muted small">(this page, then the pages its menu links to)</span>
          <input type="number" min={1} max={max} value={pages} onChange={(e) => setPages(Math.max(1, Math.min(max, +e.target.value || 1)))} /></label>
        <label>Name <span className="muted small">(optional: the site's name)</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        {me.role === 'Admin' && (
          <label className="check"><input type="checkbox" checked={fonts} onChange={(e) => setFonts(e.target.checked)} />
            <span>Add the fonts the site serves as brand fonts <span className="muted small">(only if their licence lets you use them)</span></span></label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !!unavailable}>{busy ? `Importing… ${elapsed}s (about 10 seconds a page)` : 'Import'}</button>
        </div>
      </form>
    </Dialog>
  );
}
