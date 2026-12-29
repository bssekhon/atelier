import { useMemo, useState } from 'react';
import { CodeFile, download, toHtml, toReact, toSvg, tokens } from '../doc/export';
import type { EditorCtl } from './controller';
import { fontFaceCss } from '../doc/fonts';
import { Layout } from '../doc/layout';
import { canvasMeasurer } from '../doc/render';
import { Breakpoint, cssDiff, mediaQuery } from '../doc/responsive';
import { Select } from './controls';

type Format = 'react' | 'html' | 'svg' | 'tokens';

export function CodePanel({ ctl }: { ctl: EditorCtl }) {
  const [format, setFormat] = useState<Format>('react');
  const [fileIndex, setFileIndex] = useState(0);
  const sel = ctl.selectedBoxes();
  const b = sel.length === 1 ? sel[0] : null;
  const files: CodeFile[] = useMemo(() => {
    if (format === 'tokens') { const t = tokens(ctl.store, ctl.store.collections()); return [{ name: 'tokens.json', content: t.json }, { name: 'tokens.css', content: t.css }]; }
    if (!b) return [];
    const withFonts = (list: CodeFile[]) => list.map((x) => x.name.endsWith('.css') && fontFaceCss(x.content) ? { ...x, content: fontFaceCss(x.content) + x.content } : x);
    if (format === 'react' || format === 'html') {
      // Code is the desktop design plus a media query per breakpoint (what changes there), whichever breakpoint is on screen.
      const doc = { get: (id: string | undefined) => ctl.store.base(id), children: (id: string) => ctl.store.children(id).map((n) => ctl.store.base(n.id) ?? n) };
      const build = (bp: Breakpoint | null) => {
        const L = new Layout(doc, canvasMeasurer, bp);
        const root = b.real ? L.layer(b.id) : (ctl.store.breakpoint ? null : b);
        return root ? (format === 'react' ? toReact(doc, L, root) : toHtml(doc, root)) : null;
      };
      const base = build(null) ?? (format === 'react' ? toReact(ctl.store, ctl.layout().L, b) : toHtml(ctl.store, b));
      if (b.real) {
        const queries = ctl.breakpoints.map((bp) => {
          const at = build(bp);
          const css = (list: CodeFile[] | null) => list?.find((x) => x.name.endsWith('.css'))?.content ?? '';
          return mediaQuery(bp, cssDiff(css(base), css(at)));
        }).filter(Boolean);
        if (queries.length) for (const f of base) if (f.name.endsWith('.css')) f.content += '\n' + queries.join('\n\n') + '\n';
      }
      return withFonts(base);
    }
    return [{ name: `${b.node.name ?? 'layer'}.svg`, content: toSvg(b) }];
  }, [format, b, ctl.store.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = files[Math.min(fileIndex, files.length - 1)];
  return (
    <div className="panel-body code-panel">
      <div className="row">
        <Select label="Code format" value={format} options={[['react', 'React + CSS'], ['html', 'HTML + CSS'], ['svg', 'SVG'], ['tokens', 'Design tokens']]} onChange={(v) => { setFormat(v); setFileIndex(0); }} />
      </div>
      {!f ? <p className="muted small pad">Select one layer (usually a frame or component) to see its code.</p> : (
        <>
          <div className="tabs small" role="tablist">
            {files.map((x, i) => <button key={x.name} role="tab" aria-selected={x === f} className={x === f ? 'on' : ''} onClick={() => setFileIndex(i)}>{x.name}</button>)}
          </div>
          <pre className="code" tabIndex={0} aria-label={f.name}>{f.content}</pre>
          <div className="row">
            <button onClick={() => { void navigator.clipboard.writeText(f.content).then(() => ctl.toast('Copied.'), () => ctl.toast("Couldn't copy; select the code and copy it.")); }}>Copy</button>
            <button onClick={() => files.forEach((x) => download(x.name, x.content))}>Download {files.length > 1 ? `${files.length} files` : 'file'}</button>
          </div>
          {format !== 'tokens' && <p className="muted small">Positions, sizes, auto layout (as flexbox), fills and gradients, strokes, effects and blend modes, text and variables (as CSS custom properties) are included. Image links need you signed in to Atelier; SVG export from the Design tab embeds them.</p>}
        </>
      )}
    </div>
  );
}
