import { BOOLEAN_LABELS, BooleanOp, combine, convertToVector, isShape, startPathEdit } from './vectors';
import { useState } from 'react';
import type { Box } from '../doc/layout';
import { hasLayout, textSizing } from '../doc/layout';
import type { DNode, Effect, Gradient, GradientStop, Sizing } from '../doc/model';
import { BLEND_MODES, type BlendMode, effectsOf, gradientCss, gradientFrom, stopsOf } from '../doc/effects';
import { download, embedImages, toSvg } from '../doc/export';
import { renderPng } from '../doc/render';
import { slug } from '../doc/export';
import { fieldLabel, isLink, textFieldType } from '../doc/library';
import { declineMark, PatternSuggestion, splitVariantName, suggestPatterns } from '../doc/patterns';
import { figmaNodeUrl } from './Figma';
import type { EditorCtl } from './controller';
import { brandFamilies, familyValue } from '../doc/fonts';
import { ColorField, common, MIXED, NumberField, Section, Seg, Select, Val, VarButton } from './controls';
import { APPEAR_PRESETS, SCROLL_PRESETS, type Appear, type AppearOn, type Ease, type Gesture, type LayerMotion, type Pose, type ScrollEffect } from '../doc/motion';

const FONTS: [string, string][] = [
  ['', 'System UI'], ['Arial, Helvetica, sans-serif', 'Arial'], ['"Helvetica Neue", Helvetica, Arial, sans-serif', 'Helvetica'],
  ['Verdana, sans-serif', 'Verdana'], ['"Trebuchet MS", sans-serif', 'Trebuchet MS'], ['Georgia, serif', 'Georgia'],
  ['"Times New Roman", Times, serif', 'Times New Roman'], ['ui-monospace, "Cascadia Code", Menlo, Consolas, monospace', 'Monospace'],
];
const CX: [string, string][] = [['left', 'Left'], ['right', 'Right'], ['center', 'Centre'], ['stretch', 'Left & right'], ['scale', 'Scale']];
const CY: [string, string][] = [['top', 'Top'], ['bottom', 'Bottom'], ['center', 'Centre'], ['stretch', 'Top & bottom'], ['scale', 'Scale']];

/**
 * Responsive: a top-level frame or component can follow the breakpoints; layers in plain frames get constraints (how they
 * follow their frame's size); at a breakpoint, a layer's overrides there can be reset to the desktop design.
 */
function ResponsiveSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const real = sel.filter((b) => b.real);
  if (!real.length) return null;
  const top = real.filter((b) => !b.parent && (b.node.type === 'frame' || b.node.type === 'component'));
  const inPlain = real.filter((b) => b.parent && !hasLayout(b.parent.node) || (b.parent && b.node.absolute));
  const bp = ctl.store.breakpoint;
  const overridden = bp ? real.filter((b) => (ctl.store.base(b.id)?.bp as Record<string, unknown> | undefined)?.[bp.id]) : [];
  if (!top.length && !inPlain.length && !overridden.length) return null;
  const ids = (list: Box[]) => list.map((b) => b.id);
  return (
    <Section title="Responsive">
      {top.length === real.length && (
        <label className="check" title="At each breakpoint the frame takes that width, and its layers can be changed for it">
          <input type="checkbox" checked={top.every((b) => !!ctl.store.base(b.id)?.responsive)} disabled={!ctl.canEdit}
            onChange={(e) => { ctl.store.change(top.map((b) => ({ op: 'set', id: b.id, props: { responsive: e.target.checked || null } }))); }} />
          Resizes to each breakpoint
        </label>
      )}
      {inPlain.length === real.length && (
        <div className="grid2">
          <Select label="Horizontal constraint" value={common(inPlain.map((b) => (ctl.store.get(b.id)?.constraintX as string | undefined) ?? 'left'))} options={CX} disabled={!ctl.canEdit}
            onChange={(v) => ctl.setProps(ids(inPlain), { constraintX: v === 'left' ? null : v })} />
          <Select label="Vertical constraint" value={common(inPlain.map((b) => (ctl.store.get(b.id)?.constraintY as string | undefined) ?? 'top'))} options={CY} disabled={!ctl.canEdit}
            onChange={(v) => ctl.setProps(ids(inPlain), { constraintY: v === 'top' ? null : v })} />
        </div>
      )}
      {inPlain.length === real.length && <p className="muted small">How {inPlain.length > 1 ? 'these layers follow' : 'this layer follows'} the frame when it's resized, at a breakpoint or in an instance.</p>}
      {bp && overridden.length > 0 && (
        <p className="small">Changed at {bp.name}.{' '}
          <button className="link" disabled={!ctl.canEdit} onClick={() => ctl.store.change(overridden.map((b) => {
            const all = { ...((ctl.store.base(b.id)?.bp as Record<string, unknown>) ?? {}) };
            delete all[bp.id];
            return { op: 'set', id: b.id, props: { bp: Object.keys(all).length ? all : null } };
          }))}>Reset to desktop</button>
        </p>
      )}
    </Section>
  );
}

/** The built-in fonts, the brand fonts (uploaded by Admins) and, if the layer has one that's neither, that one. */
function fontOptions(current: unknown): [string, string][] {
  const brand = brandFamilies().map((f): [string, string] => [familyValue(f), `${f} (brand)`]);
  const all = [...FONTS.slice(0, 1), ...brand, ...FONTS.slice(1)];
  if (typeof current === 'string' && current && !all.some(([v]) => v === current)) all.push([current, (/^"?([^",]+)/.exec(current)?.[1] ?? current) + ' (not installed)']);
  return all;
}
const WEIGHTS: [string, string][] = [['100', 'Thin'], ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['900', 'Black']];

export function DesignPanel({ ctl }: { ctl: EditorCtl }) {
  const sel = ctl.selectedBoxes();
  if (!sel.length) return <PagePanel ctl={ctl} />;
  const ids = sel.map((b) => b.id);
  const nodes = sel.map((b) => b.node);
  const val = <K extends keyof DNode>(k: K) => common(nodes.map((n) => n[k]));
  const set = (props: Record<string, unknown>) => ctl.setProps(ids, props);
  const each = (f: (b: Box) => Record<string, unknown>) => { ctl.store.begin(); for (const b of sel) ctl.setProps([b.id], f(b)); ctl.store.end(); };
  const allReal = sel.every((b) => b.real);
  const inLayout = (b: Box) => !!b.parent && hasLayout(b.parent.node) && !b.node.absolute;
  const anyInLayout = sel.some(inLayout);
  const containers = sel.filter((b) => ['frame', 'component', 'instance'].includes(b.node.type));
  const allContainers = containers.length === sel.length;
  const texts = sel.filter((b) => b.node.type === 'text');
  const single = sel.length === 1 ? sel[0] : null;
  const ro = !ctl.canEdit;
  const figmaKey = (ctl.store.get('root')?.figma as { fileKey?: string } | undefined)?.fileKey;

  return (
    <div className={'panel-body' + (ro ? ' readonly' : '')} aria-disabled={ro}>
      {sel.length > 1 || (single && single.parent) ? (
        <div className="align-bar" role="toolbar" aria-label="Align">
          {([['left', '⫷', 'Align left'], ['hcenter', '⫿', 'Align horizontal centres'], ['right', '⫸', 'Align right'], ['top', '⊤', 'Align top'], ['vcenter', '⊝', 'Align vertical centres'], ['bottom', '⊥', 'Align bottom']] as const).map(([k, icon, title]) => (
            <button key={k} className="icon" title={title} aria-label={title} onClick={() => ctl.align(k)}>{icon}</button>
          ))}
        </div>
      ) : null}

      {single && <ComponentSection ctl={ctl} b={single} />}
      <ResponsiveSection ctl={ctl} sel={sel} />
      {single && single.real && <PatternSection ctl={ctl} b={single} />}

      <Section title={single ? typeLabel(single) : `${sel.length} layers`}>
        <div className="grid2">
          <NumberField label="X" value={common(sel.map((b) => b.x - (b.parent?.x ?? 0)))} disabled={!allReal || anyInLayout} onChange={(v) => each((b) => ({ x: Math.round(((b.node.x ?? 0) + v - (b.x - (b.parent?.x ?? 0))) * 100) / 100 }))} />
          <NumberField label="Y" value={common(sel.map((b) => b.y - (b.parent?.y ?? 0)))} disabled={!allReal || anyInLayout} onChange={(v) => each((b) => ({ y: Math.round(((b.node.y ?? 0) + v - (b.y - (b.parent?.y ?? 0))) * 100) / 100 }))} />
          <NumberField label="W" value={common(sel.map((b) => b.w))} min={1} disabled={!allReal} onChange={(v) => each((b) => ({ w: v, ...(b.node.type === 'text' && textSizing(b.node) === 'auto-width' ? { textSize: 'auto-height' } : {}), ...(b.node.sizeX && b.node.sizeX !== 'fixed' ? { sizeX: 'fixed' } : {}) }))} />
          <NumberField label="H" value={common(sel.map((b) => b.h))} min={1} disabled={!allReal} onChange={(v) => each((b) => ({ h: v, ...(b.node.type === 'text' ? { textSize: 'fixed' } : {}), ...(b.node.sizeY && b.node.sizeY !== 'fixed' ? { sizeY: 'fixed' } : {}) }))} />
        </div>
        <SizingRow ctl={ctl} sel={sel} />
        {anyInLayout || sel.some((b) => b.node.absolute) ? (
          <label className="check"><input type="checkbox" checked={sel.every((b) => !!b.node.absolute)} onChange={(e) => each((b) => ({ absolute: e.target.checked || null, ...(e.target.checked ? { x: Math.round(b.x - (b.parent?.x ?? 0)), y: Math.round(b.y - (b.parent?.y ?? 0)), w: Math.round(b.w), h: Math.round(b.h) } : {}) }))} /> Ignore auto layout (absolute position)</label>
        ) : null}
      </Section>

      {allContainers && <AutoLayoutSection ctl={ctl} sel={containers} />}
      {allContainers && <ModesSection ctl={ctl} ids={ids} nodes={nodes} />}

      <Section title="Layer">
        <div className="row">
          <NumberField label="Op" title="Opacity (%)" value={pct(val('opacity'))} min={0} max={100} suffix="%" onChange={(v) => set({ opacity: v >= 100 ? null : v / 100 })} />
          {!texts.length && sel.every((b) => b.node.type !== 'ellipse' && b.node.type !== 'vector') && <>
            <NumberField label="Rad" title="Corner radius" value={common(nodes.map((n) => n.radius ?? 0))} min={0} onChange={(v) => set({ radius: v || null })} />
            <VarButton ctl={ctl} kind="number" bound={common(nodes.map((n) => n.vars?.radius))} onBind={(id) => bindVar(ctl, sel, 'radius', id)} />
          </>}
        </div>
        <div className="row"><span className="label-cell">Blend</span><Select label="Blend mode" value={common(nodes.map((n) => (n.blend ?? 'normal') as BlendMode))} options={BLEND_MODES.map((m) => [m, m === 'normal' ? 'Normal' : m[0].toUpperCase() + m.slice(1).replace('-', ' ')])} onChange={(m) => set({ blend: m === 'normal' ? null : m })} /></div>
        {allContainers && <label className="check"><input type="checkbox" checked={sel.every((b) => !!b.node.clip)} onChange={(e) => set({ clip: e.target.checked || null })} /> Clip content</label>}
        {sel.every((b) => ['rect', 'ellipse', 'vector', 'frame'].includes(b.node.type)) && (
          <label className="check" title="The layer isn't drawn; its outline clips the layers above it in the same frame or group, up to the next mask (Ctrl+Alt+M)">
            <input type="checkbox" checked={sel.every((b) => b.node.mask === true)} onChange={(e) => set({ mask: e.target.checked || null })} /> Use as mask
          </label>
        )}
        {single && typeof single.node.figmaId === 'string' && figmaKey && (
          <a className="small" href={figmaNodeUrl(figmaKey, single.node.figmaId)} target="_blank" rel="noreferrer" title="This layer in the Figma file it was imported from">Open in Figma ↗</a>
        )}
      </Section>

      {texts.length === sel.length && <TextSection ctl={ctl} sel={sel} />}
      <VectorSection ctl={ctl} sel={sel} />

      <PaintSection ctl={ctl} sel={sel} prop="fill" title={texts.length === sel.length ? 'Text colour' : 'Fill'} />
      <PaintSection ctl={ctl} sel={sel} prop="stroke" title="Stroke" />
      <EffectsSection ctl={ctl} sel={sel} />
      <MotionSection ctl={ctl} sel={sel} />
      {sel.every((b) => b.node.type === 'image') && (
        <Section title="Image">
          <Seg label="Image fit" value={common(nodes.map((n) => n.fit ?? 'fill'))} options={[['fill', 'Fill', 'Fill the layer (crop)'], ['fit', 'Fit', 'Fit inside the layer']]} onChange={(v) => set({ fit: v === 'fill' ? null : v })} />
        </Section>
      )}
      {single && single.real && ctl.store.ancestors(single.id).some((x) => x.type === 'component') && <ContentFieldSection ctl={ctl} b={single} />}
      {single && <ExportSection ctl={ctl} b={single} />}
    </div>
  );
}

const pct = (v: Val<number>): Val<number> => (v === MIXED ? MIXED : Math.round((v ?? 1) * 100));
const typeLabel = (b: Box) => ({ frame: 'Frame', rect: 'Rectangle', ellipse: 'Ellipse', vector: 'Vector', text: 'Text', image: 'Image', component: 'Component', instance: 'Instance' } as Record<string, string>)[b.node.type] ?? b.node.type;

function bindVar(ctl: EditorCtl, sel: Box[], prop: string, id: string | null) {
  ctl.store.begin();
  for (const b of sel) {
    const vars = { ...(ctl.isReal(b.id) ? ctl.store.get(b.id)?.vars : b.node.vars) };
    if (id) vars[prop] = id; else delete vars[prop];
    const props: Record<string, unknown> = { vars: Object.keys(vars).length ? vars : null };
    // Keep the drawn value too, so unbinding leaves the layer looking the same.
    if (!id) {
      if (prop === 'fill' || prop === 'stroke') props[prop] = b.node[prop] ?? null;
      else if (b.node[prop] !== undefined) props[prop] = b.node[prop];
    } else if ((prop === 'fill' || prop === 'stroke') && !b.node[prop]) props[prop] = prop === 'fill' ? { color: '#000000' } : { color: '#000000', width: 1 };
    ctl.setProps([b.id], props);
  }
  ctl.store.end();
}

function SizingRow({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const opts = (axis: 'x' | 'y') => {
    const o: [Sizing, string][] = [['fixed', 'Fixed']];
    if (sel.every((b) => hasLayout(b.node) || b.node.type === 'text')) o.push(['hug', 'Hug contents']);
    if (sel.every((b) => !!b.parent && hasLayout(b.parent.node) && !b.node.absolute)) o.push(['fill', 'Fill container']);
    void axis;
    return o;
  };
  const cur = (axis: 'x' | 'y') => common(sel.map((b) => {
    const s = axis === 'x' ? b.node.sizeX : b.node.sizeY;
    if (s === 'fill') return 'fill';
    if (b.node.type === 'text') { const t = textSizing(b.node); return t === 'auto-width' || (t === 'auto-height' && axis === 'y') ? 'hug' : 'fixed'; }
    return s ?? 'fixed';
  }) as Sizing[]);
  const setAxis = (axis: 'x' | 'y', v: Sizing) => {
    ctl.store.begin();
    for (const b of sel) {
      const props: Record<string, unknown> = { [axis === 'x' ? 'sizeX' : 'sizeY']: v === 'fixed' ? null : v };
      if (b.node.type === 'text') {
        const t = textSizing(b.node);
        if (v === 'hug') props.textSize = axis === 'x' ? 'auto-width' : (t === 'auto-width' ? 'auto-width' : 'auto-height');
        if (v === 'fixed') props.textSize = axis === 'x' ? (t === 'auto-width' ? 'auto-height' : t) : 'fixed';
        if (v === 'hug' || v === 'fixed') props[axis === 'x' ? 'sizeX' : 'sizeY'] = null;
        props[axis === 'x' ? 'w' : 'h'] = Math.round(axis === 'x' ? b.w : b.h);
      } else if (v !== 'hug') props[axis === 'x' ? 'w' : 'h'] = Math.round(axis === 'x' ? b.w : b.h);
      ctl.setProps([b.id], props);
    }
    ctl.store.end();
  };
  const ox = opts('x'), oy = opts('y');
  if (ox.length === 1 && oy.length === 1) return null;
  return (
    <div className="grid2">
      <Select label="Width sizing" value={cur('x')} options={ox} onChange={(v) => setAxis('x', v)} />
      <Select label="Height sizing" value={cur('y')} options={oy} onChange={(v) => setAxis('y', v)} />
    </div>
  );
}

function AutoLayoutSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const nodes = sel.map((b) => b.node);
  const ids = sel.map((b) => b.id);
  const on = sel.every((b) => hasLayout(b.node));
  const set = (props: Record<string, unknown>) => ctl.setProps(ids, props);
  const v = <K extends keyof DNode>(k: K, d: DNode[K]) => common(nodes.map((n) => n[k] ?? d));
  if (!on) {
    return (
      <Section title="Auto layout" actions={<button className="icon" title="Add auto layout (Shift+A)" aria-label="Add auto layout" onClick={() => { if (sel.length === 1 && sel[0].real) { ctl.select([sel[0].id]); ctl.autoLayout(); } else set({ layout: 'column', gap: 10, sizeX: 'hug', sizeY: 'hug' }); }}>＋</button>} />
    );
  }
  const padsSame = sel.every((b) => b.node.padT === b.node.padB && b.node.padL === b.node.padR);
  return (
    <Section title="Auto layout" actions={<button className="icon" title="Remove auto layout" aria-label="Remove auto layout" onClick={() => sel.forEach((b) => (b.real ? ctl.removeAutoLayout(b.id) : ctl.setProps([b.id], { layout: null })))}>－</button>}>
      <div className="row">
        <Seg label="Direction" value={v('layout', 'row')} options={[['row', '→', 'Horizontal'], ['column', '↓', 'Vertical']]} onChange={(d) => set({ layout: d })} />
        <NumberField label="Gap" title="Gap between layers" value={v('gap', 0)} min={0} onChange={(g) => set({ gap: g })} />
        <VarButton ctl={ctl} kind="number" bound={common(nodes.map((n) => n.vars?.gap))} onBind={(id) => bindVar(ctl, sel, 'gap', id)} />
      </div>
      <div className="row">
        <Select label="Distribute" value={v('justify', 'start')} options={[['start', 'Start'], ['center', 'Centre'], ['end', 'End'], ['between', 'Space between']]} onChange={(j) => set({ justify: j === 'start' ? null : j })} />
        <Select label="Align" value={v('align', 'start')} options={[['start', 'Align start'], ['center', 'Align centre'], ['end', 'Align end']]} onChange={(a) => set({ align: a === 'start' ? null : a })} />
      </div>
      {padsSame ? (
        <div className="grid2">
          <NumberField label="↔" title="Horizontal padding" value={v('padL', 0)} min={0} onChange={(p) => set({ padL: p, padR: p })} />
          <NumberField label="↕" title="Vertical padding" value={v('padT', 0)} min={0} onChange={(p) => set({ padT: p, padB: p })} />
        </div>
      ) : null}
      <div className="grid4">
        <NumberField label="T" title="Top padding" value={v('padT', 0)} min={0} onChange={(p) => set({ padT: p })} />
        <NumberField label="R" title="Right padding" value={v('padR', 0)} min={0} onChange={(p) => set({ padR: p })} />
        <NumberField label="B" title="Bottom padding" value={v('padB', 0)} min={0} onChange={(p) => set({ padB: p })} />
        <NumberField label="L" title="Left padding" value={v('padL', 0)} min={0} onChange={(p) => set({ padL: p })} />
      </div>
    </Section>
  );
}

function ModesSection({ ctl, ids, nodes }: { ctl: EditorCtl; ids: string[]; nodes: DNode[] }) {
  const cols = ctl.store.collections().filter((c) => (c.modeList?.length ?? 0) > 1);
  if (!cols.length) return null;
  return (
    <Section title="Variable modes">
      {cols.map((c) => (
        <div className="row" key={c.id}>
          <span className="label-cell">{c.name}</span>
          <Select label={`${c.name} mode`} value={common(nodes.map((n) => n.modes?.[c.id] ?? ''))}
            options={[['', 'Auto (inherit)'], ...(c.modeList ?? []).map((m) => [m.id, m.name] as [string, string])]}
            onChange={(m) => { ctl.store.begin(); for (const id of ids) { const n = ctl.rawOf(id); const modes = { ...(n?.modes ?? {}) }; if (m) modes[c.id] = m; else delete modes[c.id]; ctl.setProps([id], { modes: Object.keys(modes).length ? modes : null }); } ctl.store.end(); }} />
        </div>
      ))}
    </Section>
  );
}

function TextSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const nodes = sel.map((b) => b.node);
  const ids = sel.map((b) => b.id);
  const set = (props: Record<string, unknown>) => ctl.setProps(ids, props);
  const v = <K extends keyof DNode>(k: K, d: DNode[K]) => common(nodes.map((n) => n[k] ?? d));
  return (
    <Section title="Text">
      <Select label="Font" value={v('fontFamily', '')} options={fontOptions(v('fontFamily', ''))} onChange={(f) => set({ fontFamily: f || null })} />
      <div className="row">
        <Select label="Weight" value={common(nodes.map((n) => String(n.fontWeight ?? 400)))} options={WEIGHTS} onChange={(w) => set({ fontWeight: +w === 400 ? null : +w })} />
        <NumberField label="Aa" title="Font size" value={v('fontSize', 16)} min={1} onChange={(s) => set({ fontSize: s })} />
        <VarButton ctl={ctl} kind="number" bound={common(nodes.map((n) => n.vars?.fontSize))} onBind={(id) => bindVar(ctl, sel, 'fontSize', id)} />
      </div>
      <div className="row">
        <NumberField label="↕" title="Line height (× font size)" value={v('lineHeight', 1.25)} min={0.5} step={0.05} onChange={(l) => set({ lineHeight: l })} />
        <NumberField label="⇿" title="Letter spacing (px)" value={v('letterSpacing', 0)} step={0.1} onChange={(l) => set({ letterSpacing: l || null })} />
        <button className={'icon' + (nodes.every((n) => n.italic) ? ' on' : '')} title="Italic" aria-label="Italic" aria-pressed={nodes.every((n) => n.italic)} onClick={() => set({ italic: nodes.every((n) => n.italic) ? null : true })}><i>I</i></button>
      </div>
      <div className="row">
        <Seg label="Text align" value={v('textAlign', 'left')} options={[['left', '⇤', 'Align left'], ['center', '⇔', 'Align centre'], ['right', '⇥', 'Align right']]} onChange={(a) => set({ textAlign: a === 'left' ? null : a })} />
        <Seg label="Text box" value={common(nodes.map(textSizing))} options={[['auto-width', '↔', 'Auto width'], ['auto-height', '↕', 'Auto height'], ['fixed', '▢', 'Fixed size']]} onChange={(t) => { ctl.store.begin(); for (const b of sel) ctl.setProps([b.id], { textSize: t, w: Math.round(b.w), h: Math.round(b.h) }); ctl.store.end(); }} />
      </div>
      {sel.length === 1 && !sel[0].real && <p className="muted small">Text changed here is an override on this instance.</p>}
    </Section>
  );
}

function PaintSection({ ctl, sel, prop, title }: { ctl: EditorCtl; sel: Box[]; prop: 'fill' | 'stroke'; title: string }) {
  const paints = sel.map((b) => b.node[prop] as { color: string; opacity?: number; width?: number } | null | undefined);
  const has = paints.every(Boolean);
  const none = paints.every((p) => !p);
  const ids = sel.map((b) => b.id);
  const bound = common(sel.map((b) => b.node.vars?.[prop]));
  // One gradient to edit: every selected layer has the same one.
  const grads = sel.map((b) => (prop === 'fill' ? b.node.fill?.gradient ?? null : null));
  const grad = grads[0] && grads.every((g) => JSON.stringify(g) === JSON.stringify(grads[0])) ? grads[0] : null;
  const add = () => ctl.setProps(ids, { [prop]: prop === 'fill' ? { color: sel.every((b) => b.node.type === 'text') ? '#000000' : '#d9d9d9' } : { color: '#000000', width: 1 } });
  const remove = () => { bindVar(ctl, sel, prop, null); ctl.setProps(ids, { [prop]: null }); };
  return (
    <Section title={title} actions={none ? <button className="icon" title={`Add ${title.toLowerCase()}`} aria-label={`Add ${title.toLowerCase()}`} onClick={add}>＋</button> : <button className="icon" title={`Remove ${title.toLowerCase()}`} aria-label={`Remove ${title.toLowerCase()}`} onClick={remove}>－</button>}>
      {!none && prop === 'fill' && typeof bound !== 'string' && (
        <div className="row">
          <Select label="Fill type" value={has ? common(sel.map((b) => b.node.fill?.gradient?.type ?? 'solid')) : MIXED} options={[['solid', 'Solid'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']]}
            onChange={(t) => { ctl.store.begin(); for (const b of sel) { const p = b.node.fill; if (!p) continue; ctl.setProps([b.id], { fill: t === 'solid' ? { ...p, gradient: null, color: p.color.slice(0, 7) } : { ...p, gradient: p.gradient ? { ...p.gradient, type: t } : gradientFrom(p.color, t) } }); } ctl.store.end(); }} />
        </div>
      )}
      {!none && prop === 'fill' && typeof bound !== 'string' && grad && <GradientEditor ctl={ctl} sel={sel} g={grad} />}
      {!none && (
        <div className="row">
          {typeof bound === 'string' || grad ? null : <ColorField label={title} value={has ? common(paints.map((p) => p!.color)) : MIXED} onChange={(c) => { ctl.store.begin(); for (const b of sel) ctl.setProps([b.id], { [prop]: { ...(b.node[prop] as object ?? { width: 1 }), color: c } }); ctl.store.end(); }} />}
          {prop === 'fill' && typeof bound !== 'string' && <NumberField label="%" title={`${title} opacity`} value={has ? pct(common(paints.map((p) => p!.opacity ?? 1))) : MIXED} min={0} max={100} onChange={(o) => { ctl.store.begin(); for (const b of sel) { const p = b.node.fill; if (p) ctl.setProps([b.id], { fill: { ...p, opacity: o >= 100 ? undefined : o / 100 } }); } ctl.store.end(); }} />}
          {prop === 'stroke' && <NumberField label="W" title="Stroke width" value={has ? common(paints.map((p) => p!.width ?? 1)) : MIXED} min={0} onChange={(w) => { ctl.store.begin(); for (const b of sel) { const p = b.node.stroke; if (p) ctl.setProps([b.id], { stroke: { ...p, width: w } }); } ctl.store.end(); }} />}
          <VarButton ctl={ctl} kind="color" bound={bound} onBind={(id) => bindVar(ctl, sel, prop, id)} />
        </div>
      )}
    </Section>
  );
}

const EFFECT_TYPES: [Effect['type'], string][] = [['drop', 'Drop shadow'], ['inner', 'Inner shadow'], ['layer-blur', 'Layer blur'], ['bg-blur', 'Background blur']];
const newEffect = (type: Effect['type']): Effect => (type === 'drop' || type === 'inner' ? { type, x: 0, y: type === 'drop' ? 4 : 2, blur: type === 'drop' ? 12 : 6, color: '#00000040' } : { type, radius: type === 'bg-blur' ? 16 : 4 });
const alphaPct = (c: string) => Math.round(parseInt(c.slice(7, 9) || 'ff', 16) / 2.55);
const withAlpha = (c: string, pctv: number) => c.slice(0, 7) + (pctv >= 100 ? '' : Math.round(pctv * 2.55).toString(16).padStart(2, '0'));

/** Drop and inner shadows, layer blur and background blur, in order (the first is on top, as in CSS). */
const EASES: [Ease, string][] = [['out', 'Ease out'], ['inout', 'Ease in and out'], ['in', 'Ease in'], ['linear', 'Linear'], ['spring', 'Spring']];
const APPEAR_ON: [AppearOn | 'none', string][] = [['none', 'None'], ['load', 'When the page loads'], ['view', 'When scrolled into view'], ['repeat', 'Each time it comes into view']];

/** Motion on the published page: appear (on load or scrolled into view), hover and press. Played in Present and by ▶ here. */
function MotionSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const real = sel.filter((b) => b.node.type !== 'instance' || b.real);
  if (!real.length) return null;
  const all = real.map((b) => (b.node.motion ?? null) as LayerMotion | null);
  const same = all.every((m) => JSON.stringify(m) === JSON.stringify(all[0]));
  const m: LayerMotion = (same ? all[0] : null) ?? {};
  const write = (next: LayerMotion) => {
    // Leave out unset values at every level: an empty setting (say, no delay) sent as null is refused by the server,
    // which used to put the old effect back.
    const strip = (o: unknown): unknown => (o && typeof o === 'object' && !Array.isArray(o)
      ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, strip(v)])) : o);
    const clean = strip(Object.fromEntries(Object.entries(next).filter(([, v]) => v))) as LayerMotion;
    ctl.setProps(real.map((b) => b.id), { motion: Object.keys(clean).length ? clean : null });
  };
  const ap = m.appear;
  const setAp = (p: Partial<Appear>) => write({ ...m, appear: { ...(ap ?? { on: 'view' }), ...p } as Appear });
  const setG = (g: 'hover' | 'press', p: Partial<Gesture> | null) => write({ ...m, [g]: p === null ? undefined : { ...(m[g] ?? {}), ...p } });
  const preset = ap ? APPEAR_PRESETS.find(([, , pose]) => ['opacity', 'x', 'y', 'scale', 'rotate', 'blur'].every((k) => (pose as Record<string, number | undefined>)[k] === (ap as unknown as Record<string, number | undefined>)[k]))?.[0] ?? 'custom' : 'none';
  const pctOf = (v: number | undefined, d = 1) => Math.round((v ?? d) * 100);
  const any = !!(m.appear || m.hover || m.press || m.scroll || m.stagger);
  const sc = m.scroll;
  const scrollPreset = sc ? SCROLL_PRESETS.find(([, , e]) => JSON.stringify(e) === JSON.stringify(sc))?.[0] ?? 'custom' : 'none';
  const setEnd = (end: 'from' | 'to', p: Partial<Pose>) => {
    const next: ScrollEffect = { from: { ...(sc?.from ?? {}) }, to: { ...(sc?.to ?? {}) } };
    for (const [k, v] of Object.entries(p)) { if (v === undefined) delete (next[end] as Record<string, number>)[k]; else (next[end] as Record<string, number>)[k] = v; }
    write({ ...m, scroll: next });
  };
  const hasKids = real.every((b) => b.children.length > 0);
  // Preview the layers and what's in them (a stagger plays the children).
  const previewIds = () => { const ids: string[] = []; const walk = (b: Box) => { ids.push(b.id); b.children.forEach(walk); }; real.forEach(walk); return ids; };
  return (
    <Section title="Motion" actions={any && <button className="icon" title="Preview the motion on the canvas" aria-label="Preview motion" onClick={() => ctl.previewMotion(previewIds())}>▶</button>}>
      {!same && <p className="muted small">The selected layers move differently. Changing it gives them all the same.</p>}
      <div className="row"><span className="label-cell">Appear</span>
        <Select label="When it appears" value={ap?.on ?? 'none'} options={APPEAR_ON} onChange={(v) => (v === 'none' ? write({ ...m, appear: undefined }) : setAp(ap ? { on: v } : { on: v, opacity: 0, y: 24, duration: 500, ease: 'out' }))} />
      </div>
      {ap && (
        <>
          <div className="row"><span className="label-cell">Effect</span>
            <Select label="Appear effect" value={preset} options={[...APPEAR_PRESETS.map(([k, l]) => [k, l] as [string, string]), ['custom', 'Custom']]}
              onChange={(k) => { const p = APPEAR_PRESETS.find(([id]) => id === k)?.[2]; if (p) write({ ...m, appear: { on: ap.on, duration: ap.duration, delay: ap.delay, ease: ap.ease, ...p } }); }} />
          </div>
          <p className="muted small">Starts from:</p>
          <div className="row">
            <NumberField label="Op" title="Opacity at the start (%)" value={pctOf(ap.opacity)} min={0} max={100} suffix="%" onChange={(v) => setAp({ opacity: v >= 100 ? undefined : v / 100 })} />
            <NumberField label="X" title="Moved across at the start (px)" value={ap.x ?? 0} min={-2000} max={2000} onChange={(v) => setAp({ x: v || undefined })} />
            <NumberField label="Y" title="Moved down at the start (px)" value={ap.y ?? 0} min={-2000} max={2000} onChange={(v) => setAp({ y: v || undefined })} />
          </div>
          <div className="row">
            <NumberField label="Sc" title="Scale at the start (%)" value={pctOf(ap.scale)} min={0} max={400} suffix="%" onChange={(v) => setAp({ scale: v === 100 ? undefined : v / 100 })} />
            <NumberField label="°" title="Turned at the start (degrees)" value={ap.rotate ?? 0} min={-720} max={720} onChange={(v) => setAp({ rotate: v || undefined })} />
            <NumberField label="Blur" title="Blurred at the start (px)" value={ap.blur ?? 0} min={0} max={100} onChange={(v) => setAp({ blur: v || undefined })} />
          </div>
          <div className="row">
            <NumberField label="ms" title="Duration (milliseconds)" value={ap.duration ?? 500} min={0} max={10000} step={50} onChange={(v) => setAp({ duration: v })} />
            <NumberField label="Wait" title="Delay before it starts (milliseconds)" value={ap.delay ?? 0} min={0} max={10000} step={50} onChange={(v) => setAp({ delay: v || undefined })} />
          </div>
          <div className="row"><span className="label-cell">Easing</span><Select label="Easing" value={ap.ease ?? 'out'} options={EASES} onChange={(v) => setAp({ ease: v })} /></div>
        </>
      )}
      <div className="row"><span className="label-cell">On scroll</span>
        <Select label="Scroll effect" value={scrollPreset} options={[['none', 'None'], ...SCROLL_PRESETS.map(([k, l]) => [k, l] as [string, string]), ['custom', 'Custom']]}
          onChange={(k) => { if (k === 'none') write({ ...m, scroll: undefined }); else { const e = SCROLL_PRESETS.find(([id]) => id === k)?.[2]; if (e) write({ ...m, scroll: JSON.parse(JSON.stringify(e)) }); } }} />
      </div>
      {sc && (['from', 'to'] as const).map((end) => (
        <div key={end}>
          <p className="muted small">{end === 'from' ? 'As it comes in at the bottom:' : 'As it leaves at the top:'}</p>
          <div className="row">
            <NumberField label="Y" title="Moved down (px)" value={sc[end].y ?? 0} min={-2000} max={2000} onChange={(v) => setEnd(end, { y: v || undefined })} />
            <NumberField label="Sc" title="Scale (%)" value={pctOf(sc[end].scale)} min={0} max={400} suffix="%" onChange={(v) => setEnd(end, { scale: v === 100 ? undefined : v / 100 })} />
          </div>
          <div className="row">
            <NumberField label="Op" title="Opacity (%)" value={pctOf(sc[end].opacity)} min={0} max={100} suffix="%" onChange={(v) => setEnd(end, { opacity: v >= 100 ? undefined : v / 100 })} />
            <NumberField label="°" title="Turned (degrees)" value={sc[end].rotate ?? 0} min={-720} max={720} onChange={(v) => setEnd(end, { rotate: v || undefined })} />
          </div>
        </div>
      ))}
      {hasKids && (
        <div className="row"><span className="label-cell">Stagger</span>
          <NumberField label="ms" title="The layers in it with an appear effect start one after another, this far apart (the items of a list too)" value={m.stagger ?? 0} min={0} max={2000} step={20} onChange={(v) => write({ ...m, stagger: v || undefined })} />
        </div>
      )}
      <label className="check"><input type="checkbox" checked={!!m.hover} onChange={(e) => setG('hover', e.target.checked ? { scale: 1.03, y: -2, duration: 200 } : null)} /> On hover</label>
      {m.hover && (
        <div className="row">
          <NumberField label="Sc" title="Scale on hover (%)" value={pctOf(m.hover.scale)} min={0} max={400} suffix="%" onChange={(v) => setG('hover', { scale: v === 100 ? undefined : v / 100 })} />
          <NumberField label="Y" title="Moved down on hover (px; negative lifts it)" value={m.hover.y ?? 0} min={-2000} max={2000} onChange={(v) => setG('hover', { y: v || undefined })} />
          <NumberField label="Op" title="Opacity on hover (%)" value={pctOf(m.hover.opacity)} min={0} max={100} suffix="%" onChange={(v) => setG('hover', { opacity: v >= 100 ? undefined : v / 100 })} />
          <label className="check" title="Settle with a little bounce"><input type="checkbox" checked={m.hover.ease === 'spring'} onChange={(e) => setG('hover', { ease: e.target.checked ? 'spring' : undefined })} /> Spring</label>
        </div>
      )}
      <label className="check"><input type="checkbox" checked={!!m.press} onChange={(e) => setG('press', e.target.checked ? { scale: 0.97, duration: 120 } : null)} /> On press</label>
      {m.press && (
        <div className="row">
          <NumberField label="Sc" title="Scale while pressed (%)" value={pctOf(m.press.scale)} min={0} max={400} suffix="%" onChange={(v) => setG('press', { scale: v === 100 ? undefined : v / 100 })} />
          <NumberField label="ms" title="Duration (milliseconds)" value={m.press.duration ?? 120} min={0} max={10000} step={10} onChange={(v) => setG('press', { duration: v })} />
          <label className="check" title="Settle with a little bounce"><input type="checkbox" checked={m.press.ease === 'spring'} onChange={(e) => setG('press', { ease: e.target.checked ? 'spring' : undefined })} /> Spring</label>
        </div>
      )}
      {any && <p className="muted small">Plays on the published page and in the presentation. Visitors who ask their system for less motion don't see it.</p>}
    </Section>
  );
}

function EffectsSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const lists = sel.map((b) => effectsOf(b.node));
  const same = lists.every((l) => JSON.stringify(l) === JSON.stringify(lists[0]));
  const list = same ? lists[0] : null;
  const isText = sel.every((b) => b.node.type === 'text');
  const write = (next: Effect[]) => { ctl.store.begin(); ctl.setProps(sel.map((b) => b.id), { effects: next.length ? next : null, shadow: null }); ctl.store.end(); };
  const upd = (i: number, p: Record<string, unknown>) => list && write(list.map((x, j) => (j === i ? ({ ...x, ...p } as Effect) : x)));
  const types = isText ? EFFECT_TYPES.filter(([t]) => t === 'drop' || t === 'layer-blur') : EFFECT_TYPES;
  return (
    <Section title="Effects" actions={<button className="icon" title="Add effect" aria-label="Add effect" onClick={() => write([newEffect('drop'), ...(list ?? [])])}>＋</button>}>
      {!list ? <p className="muted small">The selected layers have different effects. ＋ gives them all the same.</p> : list.map((fx, i) => (
        <div key={i} className={`effect${fx.hidden ? ' off' : ''}`}>
          <div className="row">
            <Select label="Effect type" value={fx.type} options={types} onChange={(t) => list && write(list.map((x, j) => (j === i ? { ...newEffect(t), ...('color' in x && (t === 'drop' || t === 'inner') ? { x: x.x, y: x.y, blur: x.blur, spread: x.spread, color: x.color } : {}), ...(x.hidden ? { hidden: true } : {}) } as Effect : x)))} />
            <button className="icon" title={fx.hidden ? 'Show effect' : 'Hide effect'} aria-label={fx.hidden ? 'Show effect' : 'Hide effect'} onClick={() => upd(i, { hidden: fx.hidden ? undefined : true })}>{fx.hidden ? '◌' : '●'}</button>
            <button className="icon" title="Remove effect" aria-label="Remove effect" onClick={() => write(list.filter((_, j) => j !== i))}>－</button>
          </div>
          {fx.type === 'drop' || fx.type === 'inner' ? (
            <>
              <div className="grid4">
                <NumberField label="X" title="Shadow x" value={fx.x} onChange={(x) => upd(i, { x })} />
                <NumberField label="Y" title="Shadow y" value={fx.y} onChange={(y) => upd(i, { y })} />
                <NumberField label="B" title="Shadow blur" value={fx.blur} min={0} onChange={(blur) => upd(i, { blur })} />
                {!isText && <NumberField label="S" title="Shadow spread" value={fx.spread ?? 0} onChange={(spread) => upd(i, { spread: spread || undefined })} />}
              </div>
              <div className="row">
                <ColorField label="Shadow" value={fx.color.slice(0, 7)} onChange={(c) => upd(i, { color: c + fx.color.slice(7, 9) })} />
                <NumberField label="%" title="Shadow opacity" value={alphaPct(fx.color)} min={0} max={100} onChange={(o) => upd(i, { color: withAlpha(fx.color, o) })} />
              </div>
            </>
          ) : (
            <NumberField label="Blur" title={fx.type === 'bg-blur' ? 'Background blur' : 'Layer blur'} value={(fx as { radius: number }).radius} min={0} onChange={(radius) => upd(i, { radius })} />
          )}
        </div>
      ))}
      {list?.some((x) => x.type === 'bg-blur') && <p className="muted small">Background blur shows through a see-through fill (lower the fill's %).</p>}
    </Section>
  );
}

/** A gradient's type, angle and stops (for one layer, or several with the same gradient). */
function GradientEditor({ ctl, sel, g }: { ctl: EditorCtl; sel: Box[]; g: Gradient }) {
  const write = (next: Gradient) => { ctl.store.begin(); for (const b of sel) { const p = b.node.fill; if (p) ctl.setProps([b.id], { fill: { ...p, gradient: next, color: stopsOf(next)[0].color.slice(0, 7) } }); } ctl.store.end(); };
  const stops = g.stops;
  const setStop = (i: number, p: Partial<GradientStop>) => write({ ...g, stops: stops.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <div className="gradient">
      <div className="gradient-bar" style={{ background: gradientCss({ ...g, type: 'linear', angle: 90 }) }} aria-hidden />
      {g.type === 'linear' && <NumberField label="∠" title="Gradient angle (degrees; 180 runs top to bottom)" value={g.angle ?? 180} onChange={(angle) => write({ ...g, angle: ((angle % 360) + 360) % 360 })} suffix="°" />}
      {stops.map((st, i) => (
        <div key={i} className="row">
          <NumberField label="At" title="Stop position (%)" value={Math.round(st.pos * 100)} min={0} max={100} suffix="%" onChange={(v) => setStop(i, { pos: v / 100 })} />
          <ColorField label={`Stop ${i + 1}`} value={st.color.slice(0, 7)} onChange={(c) => setStop(i, { color: c + st.color.slice(7, 9) })} />
          <NumberField label="%" title="Stop opacity" value={alphaPct(st.color)} min={0} max={100} onChange={(o) => setStop(i, { color: withAlpha(st.color, o) })} />
          {stops.length > 2 && <button className="icon" title="Remove stop" aria-label="Remove stop" onClick={() => write({ ...g, stops: stops.filter((_, j) => j !== i) })}>－</button>}
        </div>
      ))}
      <button className="link" onClick={() => { const s = stopsOf(g); const a = s[s.length - 2], b2 = s[s.length - 1]; write({ ...g, stops: [...stops, { pos: Math.round(((a.pos + b2.pos) / 2) * 100) / 100, color: b2.color }] }); }}>＋ Add stop</button>
    </div>
  );
}

function ComponentSection({ ctl, b }: { ctl: EditorCtl; b: Box }) {
  const n = b.node;
  if (n.type === 'component' && b.real) {
    const count = [...ctl.store.nodes.values()].filter((x) => x.type === 'instance' && x.componentId === b.id).length;
    return (
      <Section title="Component">
        <p className="muted small">{count ? `${count} instance${count > 1 ? 's' : ''} in this file.` : 'No instances yet.'}</p>
        <textarea className="desc" aria-label="Component description" placeholder="Description (shown in Assets)" defaultValue={n.description ?? ''} onBlur={(e) => e.target.value !== (n.description ?? '') && ctl.setProps([b.id], { description: e.target.value || null })} onKeyDown={(e) => e.stopPropagation()} />
        <button onClick={() => ctl.createInstance(b.id, { x: b.x + b.w + 40 + b.w / 2, y: b.y + b.h / 2 })}>Create instance</button>
      </Section>
    );
  }
  if (n.type === 'instance') {
    const comp = ctl.store.get(n.componentId);
    const realInst = b.real ? b.id : b.instance;
    const own = b.real ? ctl.store.get(b.id) : null;
    const overrides = own?.overrides ? Object.keys(own.overrides).length : 0;
    return (
      <Section title="Instance">
        <p className="small">Of <button className="link" onClick={() => comp && ctl.reveal(comp.id)}>❖ {comp?.name ?? 'a deleted component'}</button></p>
        <div className="row wrap">
          {comp && <button onClick={() => ctl.reveal(comp.id)}>Go to main component</button>}
          {b.real && <button onClick={() => ctl.detach(b.id)} title="Turn into ordinary layers">Detach</button>}
          {b.real && overrides > 0 && <button onClick={() => ctl.setProps([b.id], { overrides: null })}>Reset {overrides} override{overrides > 1 ? 's' : ''}</button>}
        </div>
        {!b.real && realInst && <p className="muted small">This layer is inside an instance; changes are kept as overrides.</p>}
      </Section>
    );
  }
  if (!b.real) {
    const inst = ctl.box(b.instance);
    const path = b.path;
    const ov = inst ? ctl.store.get(inst.id)?.overrides?.[path ?? ''] : undefined;
    return (
      <Section title="In an instance">
        <p className="muted small">Changes here are overrides on <button className="link" onClick={() => inst && ctl.select([inst.id])}>{inst?.node.name ?? 'the instance'}</button>.</p>
        {ov && <button onClick={() => ctl.setProps([b.id], Object.fromEntries(Object.keys(ov).map((k) => [k, null])))}>Reset overrides</button>}
      </Section>
    );
  }
  return null;
}

/** Applies "Mark it" or "Not a pattern" to every layer a suggestion is about, as one undoable change. */
export function applyMarks(ctl: EditorCtl, marks: Record<string, Record<string, unknown>>) {
  ctl.store.begin();
  for (const [id, props] of Object.entries(marks)) ctl.setProps([id], props);
  ctl.store.end();
}

/** A suggestion with its buttons: mark it, turn it down for good, or go to the layer. */
export function PatternHint({ ctl, s, here }: { ctl: EditorCtl; s: PatternSuggestion; here?: string }) {
  return (
    <div className="warn pattern-hint" role="note">
      <strong>{s.title}</strong>
      <div className="small">{s.detail}</div>
      <div className="row wrap">
        <button className="primary" disabled={!ctl.canEdit} onClick={() => applyMarks(ctl, s.mark)}>{s.kind === 'list' ? 'Make it a list' : s.kind === 'slot' ? 'Make it a slot' : 'Make a variant set'}</button>
        <button disabled={!ctl.canEdit} onClick={() => applyMarks(ctl, declineMark(ctl.store, s))}>Not a pattern</button>
        {!s.ids.includes(here ?? '') && <button className="link" onClick={() => ctl.reveal(s.ids[0])}>Show</button>}
      </div>
    </div>
  );
}

/**
 * Patterns for the published library: on a component, its variant set; on a frame inside one, a list (repeated for each
 * item) or a slot (authors place components there). Suggestions show what looks like a pattern but isn't marked.
 */
function PatternSection({ ctl, b }: { ctl: EditorCtl; b: Box }) {
  const n = ctl.store.get(b.id);
  if (!n) return null;
  const ancestors = ctl.store.ancestors(b.id);
  const comp = n.type === 'component' ? n : ancestors.find((x) => x.type === 'component');
  if (!comp) return null;
  const isRoot = comp.id === n.id;
  const containerish = n.type === 'frame' || isRoot;
  const inList = ancestors.slice(0, ancestors.indexOf(comp) + 1).some((x) => x.cmsList);
  const suggestions = suggestPatterns(ctl.store, ctl.store.nodes.values(), comp.id).filter((s) => isRoot || s.ids.includes(n.id));
  if (!isRoot && !containerish && !suggestions.length) return null;
  const set = (props: Record<string, unknown>) => ctl.setProps([b.id], props);
  const sets = [...new Set([...ctl.store.nodes.values()].map((x) => (typeof x.variantSet === 'string' ? x.variantSet.trim() : '')).filter(Boolean))];
  const guess = splitVariantName(n.name);
  return (
    <Section title="Pattern">
      {isRoot && (
        <>
          <div className="row">
            <span className="label-cell">Variant set</span>
            <input aria-label="Variant set" list="atl-variant-sets" placeholder={guess ? `e.g. ${guess[0]}` : 'None'} defaultValue={n.variantSet ?? ''} key={b.id + ':set'}
              onKeyDown={(e) => e.stopPropagation()} onBlur={(e) => e.target.value.trim() !== (n.variantSet ?? '') && set({ variantSet: e.target.value.trim() || null })} />
            <datalist id="atl-variant-sets">{sets.map((x) => <option key={x} value={x} />)}</datalist>
          </div>
          {n.variantSet && (
            <div className="row">
              <span className="label-cell">Variant</span>
              <input aria-label="Variant name" placeholder={guess?.[1] ?? n.name ?? 'Default'} defaultValue={n.variantName ?? ''} key={b.id + ':name'}
                onKeyDown={(e) => e.stopPropagation()} onBlur={(e) => e.target.value.trim() !== (n.variantName ?? '') && set({ variantName: e.target.value.trim() || null })} />
            </div>
          )}
        </>
      )}
      {containerish && !inList && (
        <>
          <label className="check"><input type="checkbox" checked={!!n.cmsList} disabled={!!n.cmsSlot}
            onChange={(e) => set({ cmsList: e.target.checked || null })} /> Repeat for each item (list)</label>
          {!isRoot && <label className="check"><input type="checkbox" checked={!!n.cmsSlot} disabled={!!n.cmsList}
            onChange={(e) => set({ cmsSlot: e.target.checked || null })} /> Slot: authors add components here</label>}
        </>
      )}
      <p className="muted small">
        {n.cmsList ? 'The first part is the item’s design; every part is a sample item. Authors add, remove and reorder items.'
          : n.cmsSlot ? 'Authors place other components here. What’s drawn inside is only a preview.'
          : isRoot && n.variantSet ? `Publishes as one “${n.variantSet}” with a variant authors pick; the top-left variant is the default.`
          : inList ? 'Inside a list item: each item gets these fields.'
          : 'Mark repeating parts as a list, content areas as slots, and versions of a component as a variant set.'}
      </p>
      {suggestions.map((s) => <PatternHint key={s.kind + s.ids.join()} ctl={ctl} s={s} here={b.id} />)}
    </Section>
  );
}

/** How a layer inside a component appears in the published library: a content field Keystone authors fill in, a link, or fixed. */
function ContentFieldSection({ ctl, b }: { ctl: EditorCtl; b: Box }) {
  const n = ctl.store.get(b.id)!;
  const set = (props: Record<string, unknown>) => ctl.setProps([b.id], props);
  const fieldish = n.type === 'text' || n.type === 'image';
  const auto = isLink({ ...n, cmsLink: undefined }, ctl.store);
  const type = n.type === 'text' ? textFieldType(n) : n.type === 'image' ? (n.cmsType === 'none' ? null : 'image') : null;
  return (
    <Section title="Content field">
      {fieldish && (
        <>
          <div className="row">
            <span className="label-cell">Field</span>
            <Select label="Content field type" value={(n.cmsType ?? 'auto') as string} onChange={(v) => set({ cmsType: v === 'auto' ? null : v })}
              options={n.type === 'text' ? [['auto', 'Automatic'], ['text', 'Text'], ['multiline', 'Multi-line text'], ['rich', 'Rich text'], ['none', 'Fixed (no field)']] : [['auto', 'Image field'], ['none', 'Fixed (no field)']]} />
          </div>
          {type && (
            <div className="row">
              <span className="label-cell">Name</span>
              <input aria-label="Field name" placeholder={fieldLabel({ ...n, cmsName: undefined })} defaultValue={n.cmsName ?? ''} key={b.id} onKeyDown={(e) => e.stopPropagation()}
                onBlur={(e) => e.target.value.trim() !== (n.cmsName ?? '') && set({ cmsName: e.target.value.trim() || null })} />
            </div>
          )}
        </>
      )}
      <div className="row">
        <span className="label-cell">Link</span>
        <Select label="Link" value={n.cmsLink === true ? 'yes' : n.cmsLink === false ? 'no' : 'auto'} onChange={(v) => set({ cmsLink: v === 'auto' ? null : v === 'yes' })}
          options={[['auto', `Automatic (${auto ? 'link' : 'no link'})`], ['yes', 'Link'], ['no', 'Not a link']]} />
      </div>
      <p className="muted small">{type ? `Keystone authors fill in “${fieldLabel(n)}” (${type === 'multiline' ? 'multi-line text' : type === 'rich' ? 'rich text' : type}).` : fieldish ? 'Stays as designed.' : ''}{isLink(n, ctl.store) ? ' It links to a URL authors choose.' : ''} Publish the library to send changes.</p>
    </Section>
  );
}

function ExportSection({ ctl, b }: { ctl: EditorCtl; b: Box }) {
  const [scale, setScale] = useState('2');
  const [fmt, setFmt] = useState<'png' | 'svg'>('png');
  const [busy, setBusy] = useState(false);
  const name = slug(b.node.name ?? 'export');
  const go = async () => {
    setBusy(true);
    try {
      if (fmt === 'png') download(`${name}@${scale}x.png`, await renderPng(b, +scale, ctl.images));
      else download(`${name}.svg`, toSvg(b, await embedImages(b)), 'image/svg+xml');
    } catch (e) { ctl.toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Section title="Export">
      <div className="row">
        <Select label="Format" value={fmt} options={[['png', 'PNG'], ['svg', 'SVG']]} onChange={setFmt} />
        {fmt === 'png' && <Select label="Scale" value={scale} options={[['1', '1×'], ['2', '2×'], ['3', '3×'], ['4', '4×']]} onChange={setScale} />}
        <button onClick={go} disabled={busy}>{busy ? 'Exporting…' : `Export ${b.node.name ?? ''}`.trim()}</button>
      </div>
    </Section>
  );
}

/** Vectors: their lines' ends and joins, how overlapping parts fill, editing points; combining shapes; shapes → vectors. */
function VectorSection({ ctl, sel }: { ctl: EditorCtl; sel: Box[] }) {
  const real = sel.filter((b) => b.real);
  const shapes = real.filter((b) => isShape(b.node));
  const vectors = sel.filter((b) => b.node.type === 'vector');
  const convertible = real.filter((b) => b.node.type === 'rect' || b.node.type === 'ellipse');
  if (!vectors.length && shapes.length < 2 && !convertible.length) return null;
  const set = (props: Record<string, unknown>) => ctl.setProps(vectors.map((b) => b.id), props);
  const nodes = vectors.map((b) => b.node);
  return (
    <Section title={vectors.length === sel.length ? 'Vector' : 'Shapes'}>
      {vectors.length === sel.length && <>
        <div className="row"><span className="label-cell">Ends</span><Seg label="Line ends" value={common(nodes.map((n) => n.strokeCap ?? 'butt'))} options={[['butt', 'Flat', 'Lines stop at their end points'], ['round', 'Round', 'Rounded ends'], ['square', 'Square', 'Squared ends past the end points']]} onChange={(v) => set({ strokeCap: v === 'butt' ? null : v })} /></div>
        <div className="row"><span className="label-cell">Joins</span><Seg label="Line joins" value={common(nodes.map((n) => n.strokeJoin ?? 'miter'))} options={[['miter', 'Sharp', 'Sharp corners'], ['round', 'Round', 'Rounded corners'], ['bevel', 'Bevel', 'Cut-off corners']]} onChange={(v) => set({ strokeJoin: v === 'miter' ? null : v })} /></div>
        <div className="row"><span className="label-cell">Holes</span><Seg label="Fill rule" value={common(nodes.map((n) => n.fillRule ?? 'nonzero'))} options={[['nonzero', 'Filled', 'Overlapping parts are filled'], ['evenodd', 'Even-odd', 'Overlapping parts make holes']]} onChange={(v) => set({ fillRule: v === 'nonzero' ? null : v })} /></div>
        {vectors.length === 1 && vectors[0].real && ctl.canEdit && <button onClick={() => startPathEdit(ctl, vectors[0].id)} title="Move points and handles (Enter); double-click a point to switch corner/curve; Delete removes it">Edit points</button>}
      </>}
      {ctl.canEdit && shapes.length >= 2 && (
        <div className="row bool-ops" role="group" aria-label="Combine shapes">
          {(Object.keys(BOOLEAN_LABELS) as BooleanOp[]).map((op) => <button key={op} className="small" onClick={() => combine(ctl, op)} title={BOOLEAN_TITLES[op]}>{BOOLEAN_LABELS[op]}</button>)}
        </div>
      )}
      {ctl.canEdit && convertible.length > 0 && <button className="small" onClick={() => convertToVector(ctl, convertible.map((b) => b.id))}>Convert to vector</button>}
    </Section>
  );
}

const BOOLEAN_TITLES: Record<BooleanOp, string> = {
  union: 'One shape covering all of them', subtract: 'The bottom shape with the ones above cut out',
  intersect: 'Only where they all overlap', exclude: 'Everywhere except where they overlap',
};

function PagePanel({ ctl }: { ctl: EditorCtl }) {
  const page = ctl.store.get(ctl.pageId);
  if (!page) return null;
  return (
    <div className="panel-body">
      <Section title="Page">
        <div className="row"><span className="label-cell">Background</span><ColorField label="Page background" value={page.fill?.color ?? '#e5e5e5'} onChange={(c) => ctl.setProps([page.id], { fill: { color: c } })} /></div>
      </Section>
      <ModesSection ctl={ctl} ids={[page.id]} nodes={[page]} />
      <Section title="Tips">
        <ul className="tips">
          <li><kbd>F</kbd> frame, <kbd>R</kbd> rectangle, <kbd>O</kbd> ellipse, <kbd>P</kbd> pen, <kbd>T</kbd> text, <kbd>H</kbd> or <kbd>Space</kbd> pan</li>
          <li><kbd>Shift</kbd>+<kbd>A</kbd> auto layout, <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>K</kbd> component, <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> frame selection</li>
          <li>Double-click to go into a frame or instance; <kbd>Ctrl</kbd>+click picks the deepest layer</li>
          <li><kbd>Alt</kbd>+drag duplicates; drop images onto the canvas</li>
          <li>Paste or drop an SVG to get editable vectors; double-click a vector to edit its points</li>
        </ul>
      </Section>
    </div>
  );
}
