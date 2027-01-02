import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_FONT } from '../doc/layout';
import { applyStyle, HREF, runsOf, segments, shiftRuns, styleOver, type RunStyle, type TextRun } from '../doc/runs';
import type { EditorCtl } from './controller';

interface Snap { text: string; runs: TextRun[]; a: number; b: number }

/**
 * Editing a text layer in place: an editable box over the layer, styled like it, that writes as you type. Part of the text
 * can have its own weight, slant, underline, strike-through, colour or link (the bar above it, or ⌘B / ⌘I / ⌘U / ⌘K).
 */
export function TextEditor({ ctl, id }: { ctl: EditorCtl; id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const sel = useRef({ a: 0, b: 0 });
  const composing = useRef(false);
  const hist = useRef<{ undo: Snap[]; redo: Snap[]; last: number }>({ undo: [], redo: [], last: 0 });
  const [linking, setLinking] = useState<string | null>(null);
  const [, force] = useState(0);
  const b = ctl.box(id);
  const n = b?.node;
  const text = n?.text ?? '';
  const runs = n ? runsOf(n) : [];

  useEffect(() => {
    ctl.store.begin();
    const el = ref.current!;
    el.focus();
    setSel(el, 0, text.length);
    sel.current = { a: 0, b: text.length };
    const onSel = () => { const r = getSel(el); if (r) { sel.current = r; force((x) => x + 1); } };
    document.addEventListener('selectionchange', onSel);
    return () => {
      document.removeEventListener('selectionchange', onSel);
      ctl.store.end();
      const n = ctl.box(id)?.node;
      // A text layer left empty is removed (as when you click with the text tool and type nothing).
      if (n && !(n.text ?? '').trim() && ctl.isReal(id) && ctl.store.get(id)) ctl.store.change([{ op: 'delete', id }]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl, id]);

  // The box shows the layer's text with its runs; after each change the caret goes back where it was.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !n || composing.current) return;
    const html = render(text, runs);
    if (el.dataset.html !== html) {
      const focused = document.activeElement === el;
      el.innerHTML = html;
      el.dataset.html = html;
      if (focused) setSel(el, sel.current.a, sel.current.b);
    }
  });

  if (!b || !n) return null;
  const z = ctl.camera.zoom;
  const p = ctl.toScreen(b.x, b.y);
  const finish = () => { ctl.editingText = null; ctl.emit(); ctl.redraw(); };
  const auto = (n.textSize ?? 'auto-width') === 'auto-width';

  const write = (t: string, r: TextRun[], a: number, bEnd: number, group = false) => {
    const h = hist.current;
    const now = Date.now();
    if (!group || now - h.last > 800) h.undo.push({ text, runs, a: sel.current.a, b: sel.current.b });
    if (h.undo.length > 200) h.undo.shift();
    h.redo = [];
    h.last = now;
    sel.current = { a, b: bEnd };
    ctl.setProps([id], { text: t, runs: r.length ? r : null });
  };
  const restore = (from: Snap[], to: Snap[]) => {
    const s = from.pop();
    if (!s) return;
    to.push({ text, runs, a: sel.current.a, b: sel.current.b });
    sel.current = { a: s.a, b: s.b };
    ctl.setProps([id], { text: s.text, runs: s.runs.length ? s.runs : null });
  };
  const onInput = () => {
    if (composing.current) return;
    const el = ref.current!;
    const t = readText(el);
    const r = getSel(el) ?? { a: t.length, b: t.length };
    el.dataset.html = '';   // drawn again from the model
    write(t, shiftRuns(runs, text, t), r.a, r.b, true);
  };
  const range = () => (sel.current.a === sel.current.b ? { a: 0, b: text.length } : { a: Math.min(sel.current.a, sel.current.b), b: Math.max(sel.current.a, sel.current.b) });
  const style = (patch: Partial<RunStyle>) => {
    const { a, b: e } = range();
    if (e <= a) return;
    write(text, applyStyle(runs, text.length, a, e, patch), sel.current.a, sel.current.b);
    ref.current?.focus();
  };
  const cur = (() => { const { a, b: e } = range(); return styleOver(n, runs, a, e); })();
  const base = n.fontWeight ?? 400;
  const toggle = {
    bold: () => style({ fontWeight: cur.bold ? (base >= 600 ? 400 : undefined) : base >= 600 ? undefined : 700 }),
    italic: () => style({ italic: cur.italic ? (n.italic ? false : undefined) : n.italic ? undefined : true }),
    underline: () => style({ underline: cur.underline ? undefined : true }),
    strike: () => style({ strike: cur.strike ? undefined : true }),
  };
  const keep = (e: React.MouseEvent) => e.preventDefault();   // the bar's buttons leave the selection alone

  return (
    <div ref={wrap} className="text-editor-wrap" onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) finish(); }}>
      <div ref={ref} className="text-editor" role="textbox" aria-multiline="true" aria-label="Text" spellCheck={false}
        contentEditable="plaintext-only" suppressContentEditableWarning
        style={{
          left: p.x, top: p.y, width: auto ? Math.max(20, b.w * z + 40) : b.w * z, minHeight: Math.max(b.h, b.lineHeight ?? 20) * z + 4,
          font: `${n.italic ? 'italic ' : ''}${base} ${(n.fontSize ?? 16) * z}px ${n.fontFamily || DEFAULT_FONT}`,
          lineHeight: `${(b.lineHeight ?? 20) * z}px`, letterSpacing: `${(n.letterSpacing ?? 0) * z}px`, color: n.fill?.color ?? '#000', textAlign: n.textAlign ?? 'left',
          whiteSpace: auto ? 'pre' : 'pre-wrap',
        }}
        onInput={onInput}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; onInput(); }}
        onPaste={(e) => {
          // Plain text only, whatever the clipboard holds.
          e.preventDefault();
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          const mod = e.metaKey || e.ctrlKey;
          const k = e.key.toLowerCase();
          if (e.key === 'Escape' || (e.key === 'Enter' && mod)) { e.preventDefault(); finish(); }
          else if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) restore(hist.current.redo, hist.current.undo); else restore(hist.current.undo, hist.current.redo); }
          else if (mod && k === 'y') { e.preventDefault(); restore(hist.current.redo, hist.current.undo); }
          else if (mod && k === 'b') { e.preventDefault(); toggle.bold(); }
          else if (mod && k === 'i') { e.preventDefault(); toggle.italic(); }
          else if (mod && k === 'u') { e.preventDefault(); toggle.underline(); }
          else if (mod && e.shiftKey && k === 'x') { e.preventDefault(); toggle.strike(); }
          else if (mod && k === 'k') { e.preventDefault(); setLinking(cur.href ?? ''); }
        }} />
      {ctl.canEdit && (
        <div className="text-bar" style={{ left: p.x, top: Math.max(4, p.y - 38) }} onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') keep(e); }}>
          <button className={cur.bold ? 'on' : ''} title="Bold (⌘B)" aria-pressed={cur.bold} onClick={toggle.bold}><b>B</b></button>
          <button className={cur.italic ? 'on' : ''} title="Italic (⌘I)" aria-pressed={cur.italic} onClick={toggle.italic}><i>I</i></button>
          <button className={cur.underline ? 'on' : ''} title="Underline (⌘U)" aria-pressed={cur.underline} onClick={toggle.underline}><u>U</u></button>
          <button className={cur.strike ? 'on' : ''} title="Strike-through (⌘⇧X)" aria-pressed={cur.strike} onClick={toggle.strike}><s>S</s></button>
          <label className="text-bar-color" title="Colour of the selected text">
            <input type="color" aria-label="Colour of the selected text" value={(cur.color ?? n.fill?.color ?? '#000000').slice(0, 7)}
              onChange={(e) => style({ color: e.target.value.toLowerCase() === (n.fill?.color ?? '#000000').slice(0, 7).toLowerCase() ? undefined : e.target.value })} />
          </label>
          {linking === null
            ? <button className={cur.href ? 'on' : ''} title="Link (⌘K)" onClick={() => setLinking(cur.href ?? '')}>🔗</button>
            : <form className="text-bar-link" onSubmit={(e) => { e.preventDefault(); const v = linking.trim(); if (!v || HREF.test(v)) { style({ href: v || undefined }); setLinking(null); } }}>
                <input autoFocus aria-label="Link address" placeholder="https://… or /path" value={linking} onChange={(e) => setLinking(e.target.value)}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); setLinking(null); ref.current?.focus(); } }}
                  aria-invalid={!!linking.trim() && !HREF.test(linking.trim())} />
                <button type="submit" title="Set the link">✓</button>
              </form>}
          {runs.length > 0 && <button title="Clear the styles of the selected text" onClick={() => { const { a, b: e } = range(); write(text, applyStyle(runs, text.length, a, e, { fontWeight: undefined, italic: undefined, underline: undefined, strike: undefined, color: undefined, href: undefined }), sel.current.a, sel.current.b); }}>⌫</button>}
        </div>
      )}
    </div>
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The editable box's contents: the text in spans per run; a last empty line needs a <br> to show. */
function render(text: string, runs: TextRun[]) {
  let html = '';
  for (const p of segments(runs, 0, text.length)) {
    const t = esc(text.slice(p.a, p.b));
    const r = p.run;
    if (!r) { html += t; continue; }
    const css = [
      r.fontWeight !== undefined && `font-weight:${r.fontWeight}`, r.italic !== undefined && `font-style:${r.italic ? 'italic' : 'normal'}`,
      (r.underline || r.strike) && `text-decoration:${[r.underline && 'underline', r.strike && 'line-through'].filter(Boolean).join(' ')}`,
      // A link is drawn as styled; here it's marked so you can see where it is.
      !r.underline && !r.strike && r.href && 'text-decoration:underline dotted',
      r.color && `color:${r.color}`,
    ].filter(Boolean).join(';');
    html += `<span style="${css}">${t}</span>`;
  }
  return text.endsWith('\n') || !text ? html + '<br data-end="">' : html;
}

/** The text in the box: its text, with <br>s as new lines (the last one only shows an empty line). */
function readText(el: HTMLElement) {
  let out = '';
  const walk = (node: Node) => {
    for (const c of Array.from(node.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE) out += c.nodeValue ?? '';
      else if (c.nodeName === 'BR') { if (!(c as HTMLElement).hasAttribute('data-end') || c.nextSibling) out += '\n'; }
      else {
        if ((c.nodeName === 'DIV' || c.nodeName === 'P') && out && !out.endsWith('\n')) out += '\n';
        walk(c);
      }
    }
  };
  walk(el);
  return out.replace(/\r/g, '');
}

/** A point in the box as a character offset. */
function offsetOf(el: HTMLElement, node: Node, offset: number) {
  const r = document.createRange();
  r.selectNodeContents(el);
  try { r.setEnd(node, offset); } catch { return 0; }
  const frag = document.createElement('div');
  frag.appendChild(r.cloneContents());
  return readText(frag).length;
}

function getSel(el: HTMLElement) {
  const s = window.getSelection();
  if (!s || !s.rangeCount || !el.contains(s.anchorNode)) return null;
  return { a: offsetOf(el, s.anchorNode!, s.anchorOffset), b: offsetOf(el, s.focusNode!, s.focusOffset) };
}

function pointAt(el: HTMLElement, at: number): [Node, number] {
  let left = at;
  let last: [Node, number] = [el, 0];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let c = walker.nextNode(); c; c = walker.nextNode()) {
    if (c.nodeType === Node.TEXT_NODE) {
      const len = c.nodeValue?.length ?? 0;
      if (left <= len) return [c, left];
      left -= len;
      last = [c, len];
    } else if (c.nodeName === 'BR' && !(c as HTMLElement).hasAttribute('data-end')) {
      if (left === 0) return [c.parentNode!, Array.prototype.indexOf.call(c.parentNode!.childNodes, c)];
      left -= 1;
      last = [c.parentNode!, Array.prototype.indexOf.call(c.parentNode!.childNodes, c) + 1];
    }
  }
  return last;
}

function setSel(el: HTMLElement, a: number, b: number) {
  const s = window.getSelection();
  if (!s) return;
  const [an, ao] = pointAt(el, a), [bn, bo] = pointAt(el, b);
  try { s.setBaseAndExtent(an, ao, bn, bo); } catch { /* the box changed under us */ }
}
