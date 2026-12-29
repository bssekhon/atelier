// Small inputs for the property panels.
import { useEffect, useRef, useState } from 'react';
import type { EditorCtl } from './controller';

export const MIXED = Symbol('mixed');
export type Val<T> = T | typeof MIXED | undefined;

/** The shared value of a property across the selection, or MIXED. */
export function common<T>(values: T[]): Val<T> {
  if (!values.length) return undefined;
  const first = JSON.stringify(values[0]);
  return values.every((v) => JSON.stringify(v) === first) ? values[0] : MIXED;
}

export function NumberField({ label, value, onChange, min, max, step = 1, disabled, suffix, title }: {
  label: string; value: Val<number>; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; suffix?: string; title?: string;
}) {
  const shown = value === MIXED ? '' : value === undefined ? '' : String(Math.round(value * 100) / 100);
  const [text, setText] = useState(shown);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(shown); }, [shown]);
  const commit = (t: string) => {
    if (t.trim() === '') { setText(shown); return; }
    let n: number;
    try { n = evalMath(t); } catch { setText(shown); return; }
    if (!isFinite(n)) { setText(shown); return; }
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    onChange(n);
  };
  return (
    <label className="num" title={title ?? label}>
      <span className="num-label">{label}</span>
      <input value={text} placeholder={value === MIXED ? 'Mixed' : ''} disabled={disabled} aria-label={title ?? label}
        onFocus={(e) => { focused.current = true; e.target.select(); }}
        onBlur={(e) => { focused.current = false; commit(e.target.value); }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).select(); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const cur = value === MIXED || value === undefined ? 0 : value;
            const next = cur + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? step * 10 : step);
            commit(String(Math.round(next * 1000) / 1000));
          }
          if (e.key === 'Escape') { setText(shown); (e.target as HTMLInputElement).blur(); }
          e.stopPropagation();
        }} />
      {suffix && <span className="num-suffix">{suffix}</span>}
    </label>
  );
}

/** "100+20", "50*2": simple sums in number fields, as in most design tools. */
function evalMath(t: string): number {
  const s = t.replace(/\s|px|%/g, '');
  if (!/^[-+*/().\d]+$/.test(s)) throw new Error('not a number');
  let i = 0;
  const num = (): number => {
    if (s[i] === '(') { i++; const v = expr(); i++; return v; }
    if (s[i] === '-') { i++; return -num(); }
    const m = /^\d*\.?\d+/.exec(s.slice(i));
    if (!m) throw new Error('bad');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const term = (): number => { let v = num(); while (s[i] === '*' || s[i] === '/') { const op = s[i++]; const r = num(); v = op === '*' ? v * r : v / r; } return v; };
  const expr = (): number => { let v = term(); while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; } return v; };
  const v = expr();
  if (i !== s.length) throw new Error('bad');
  return v;
}

export function ColorField({ value, onChange, label }: { value: Val<string>; onChange: (v: string) => void; label: string }) {
  const hex = value === MIXED || !value ? '' : value.slice(0, 7);
  const [text, setText] = useState(hex.replace('#', '').toUpperCase());
  useEffect(() => setText(hex.replace('#', '').toUpperCase()), [hex]);
  const commit = (t: string) => {
    let h = t.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(h)) h = h.split('').map((c) => c + c).join('');
    if (/^[0-9a-f]{6}$/i.test(h)) onChange('#' + h.toLowerCase()); else setText(hex.replace('#', '').toUpperCase());
  };
  return (
    <span className="color-field">
      <input type="color" aria-label={`${label} colour`} value={hex || '#000000'} onChange={(e) => onChange(e.target.value)} />
      <input className="hex" aria-label={`${label} hex`} value={value === MIXED ? '' : text} placeholder={value === MIXED ? 'Mixed' : ''}
        onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }} />
    </span>
  );
}

export function Select<T extends string>({ value, options, onChange, label, disabled }: { value: Val<T>; options: [T, string][]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <select aria-label={label} title={label} disabled={disabled} value={value === MIXED || value === undefined ? '' : value} onChange={(e) => onChange(e.target.value as T)}>
      {(value === MIXED || value === undefined) && <option value="">{value === MIXED ? 'Mixed' : '—'}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: Val<T>; options: [T, string, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, icon, title]) => (
        <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} title={title} aria-label={title} onClick={() => onChange(v)}>{icon}</button>
      ))}
    </div>
  );
}

export function Section({ title, children, actions }: { title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="section">
      <div className="section-head"><h3>{title}</h3>{actions}</div>
      {children}
    </section>
  );
}

/** A small "bind to variable" button: lists variables of a kind; shows the bound one. */
export function VarButton({ ctl, kind, bound, onBind }: { ctl: EditorCtl; kind: 'color' | 'number' | 'string'; bound: Val<string>; onBind: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const vars = ctl.store.collections().flatMap((c) => ctl.store.children(c.id).filter((v) => v.type === 'variable' && (v.kind ?? 'color') === kind).map((v) => ({ v, c })));
  const name = typeof bound === 'string' ? ctl.store.get(bound)?.name : undefined;
  return (
    <span className="var-btn">
      {name ? (
        <span className="var-chip" title="Bound to a variable">◆ {name}<button className="icon tiny" aria-label="Unbind variable" onClick={() => onBind(null)}>✕</button></span>
      ) : (
        <button className="icon" title="Use a variable" aria-label="Use a variable" aria-expanded={open} onClick={() => setOpen(!open)}>◇</button>
      )}
      {open && (
        <div className="menu var-menu" role="menu" onMouseLeave={() => setOpen(false)}>
          {vars.length === 0 && <p className="muted small pad">No {kind} variables yet. Add them from Variables in the top bar.</p>}
          {vars.map(({ v, c }) => (
            <button key={v.id} role="menuitem" onClick={() => { onBind(v.id); setOpen(false); }}>
              {kind === 'color' && <span className="swatch" style={{ background: String(Object.values(v.values ?? {})[0] ?? '#000') }} />}
              {v.name} <span className="muted small">{c.name}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
