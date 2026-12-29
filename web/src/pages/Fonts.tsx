// Brand fonts (Admins): upload a face (one family, weight and style per file); every file can use it from the Font list.
import { useEffect, useState } from 'react';
import { linkProps } from '../router';
import { BrandFont, brandFonts, fontFileName, loadBrandFonts } from '../doc/fonts';

const WEIGHTS: [number, string][] = [[100, 'Thin'], [200, 'Extra light'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold'], [900, 'Black']];

/** A guess at family, weight and style from a file name such as "BrandSans-SemiboldItalic.woff2". */
function guess(name: string): { family: string; weight: number; style: 'normal' | 'italic' } {
  const base = name.replace(/\.[^.]+$/, '');
  const italic = /italic|oblique/i.test(base);
  const words: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra\s*-?light|ultra\s*-?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi\s*-?bold|demi/i, 600], [/extra\s*-?bold|ultra\s*-?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];
  const weight = words.find(([re]) => re.test(base))?.[1] ?? 400;
  const family = base.split(/[-_]/)[0].replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
  return { family, weight, style: italic ? 'italic' : 'normal' };
}

export function Fonts() {
  const [list, setList] = useState<BrandFont[]>(brandFonts());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [family, setFamily] = useState('');
  const [weight, setWeight] = useState(400);
  const [style, setStyle] = useState<'normal' | 'italic'>('normal');
  const refresh = async () => { await loadBrandFonts(true); setList([...brandFonts()]); };
  useEffect(() => { document.title = 'Fonts · Atelier'; void refresh(); }, []);

  const pick = (f: File | null) => {
    setFile(f);
    if (f) { const g = guess(f.name); setFamily((cur) => cur || g.family); setWeight(g.weight); setStyle(g.style); }
  };
  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.append('file', file); form.append('family', family.trim()); form.append('weight', String(weight)); form.append('style', style);
      const r = await fetch('/api/fonts', { method: 'POST', body: form, headers: { 'X-Atelier-Request': '1' }, credentials: 'same-origin' });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.title ?? `${r.status} ${r.statusText}`);
      setFile(null);
      const input = document.getElementById('font-file') as HTMLInputElement | null;
      if (input) input.value = '';
      await refresh();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async (f: BrandFont) => {
    if (!confirm(`Remove ${f.family} ${f.weight}${f.style === 'italic' ? ' italic' : ''}? Text using it falls back to the system font.`)) return;
    const r = await fetch(`/api/fonts/${f.id}`, { method: 'DELETE', headers: { 'X-Atelier-Request': '1' }, credentials: 'same-origin' });
    if (!r.ok) setError(`Couldn't remove it (${r.status}).`);
    await refresh();
  };
  const families = [...new Set(list.map((f) => f.family))];

  return (
    <div className="dashboard">
      <header className="topbar">
        <a className="brand" {...linkProps('/')}><span className="logo" aria-hidden>◆</span> Atelier</a>
        <div className="grow" />
        <a className="button" {...linkProps('/')}>Back to files</a>
      </header>
      <main className="files">
        <div className="files-head"><h1>Fonts</h1></div>
        <p className="muted">Brand fonts for every file: text layers pick them from the Font list (marked “brand”). Upload each weight and style you use as its own file (WOFF2 is smallest). Published libraries list the fonts their components use, so programs reading them can load the same files. Only upload fonts your licence lets you use on the web.</p>
        <form className="form font-upload" onSubmit={upload}>
          <label>Font file<input id="font-file" type="file" accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf" onChange={(e) => pick(e.target.files?.[0] ?? null)} /></label>
          <label>Family<input value={family} maxLength={60} placeholder="Brand Sans" onChange={(e) => setFamily(e.target.value)} /></label>
          <label>Weight<select value={weight} onChange={(e) => setWeight(+e.target.value)}>{WEIGHTS.map(([w, n]) => <option key={w} value={w}>{w} {n}</option>)}</select></label>
          <label>Style<select value={style} onChange={(e) => setStyle(e.target.value as 'normal' | 'italic')}><option value="normal">Normal</option><option value="italic">Italic</option></select></label>
          <button className="primary" disabled={busy || !file || !family.trim()}>{busy ? 'Uploading…' : 'Upload'}</button>
        </form>
        <p className="muted small">The same family, weight and style again replaces the old file.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {families.length === 0 ? <p className="muted">No brand fonts yet: text uses system fonts.</p> : families.map((fam) => (
          <section key={fam} className="font-family">
            <h2 style={{ fontFamily: `"${fam}", system-ui` }}>{fam}</h2>
            <table className="table">
              <thead><tr><th>Sample</th><th>Weight</th><th>Style</th><th>File</th><th /></tr></thead>
              <tbody>
                {list.filter((f) => f.family === fam).map((f) => (
                  <tr key={f.id}>
                    <td className="font-sample" style={{ fontFamily: `"${f.family}", system-ui`, fontWeight: f.weight, fontStyle: f.style }}>The quick brown fox jumps over the lazy dog</td>
                    <td>{f.weight}</td><td>{f.style === 'italic' ? 'Italic' : 'Normal'}</td>
                    <td className="muted small">{f.format.toUpperCase()} · {Math.max(1, Math.round(f.bytes / 1024))} KB</td>
                    <td className="row-actions">
                      <a className="button" href={`/api/fonts/${f.id}/file?download=1`} download={fontFileName(f)}>Download</a>
                      <button className="danger" onClick={() => remove(f)}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </main>
    </div>
  );
}
