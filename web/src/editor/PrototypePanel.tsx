import { PROTOTYPE_URL, type Interaction, type InteractionAction, type OverlayPosition, type Transition } from '../doc/model';
import type { EditorCtl } from './controller';
import { useState } from 'react';
import { NumberField, Section, Select } from './controls';

const TRANSITIONS: [Transition, string][] = [['instant', 'Instant'], ['dissolve', 'Dissolve'], ['smart', 'Smart animate'], ['slide-left', 'Slide in from right'], ['slide-right', 'Slide in from left'], ['slide-up', 'Slide up'], ['slide-down', 'Slide down']];
const OVERLAY_TRANSITIONS = TRANSITIONS.filter(([t]) => t !== 'smart');
const ACTIONS: [InteractionAction | 'none', string][] = [['none', 'Nothing'], ['navigate', 'Go to a frame'], ['overlay', 'Open an overlay'], ['back', 'Go back'], ['close', 'Close the overlay'], ['url', 'Open a web address']];
const POSITIONS: [OverlayPosition, string][] = [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']];

/** Click → go to a frame, with a transition. Links are drawn as arrows on the canvas while this tab is open. */
export function PrototypePanel({ ctl }: { ctl: EditorCtl }) {
  const page = ctl.store.get(ctl.pageId)!;
  const frames = ctl.store.children(ctl.pageId).filter((n) => n.type === 'frame' || n.type === 'component').sort((a, b) => Number(a.type === 'component') - Number(b.type === 'component'));
  const sel = ctl.selectedBoxes().filter((b) => b.real);
  const present = (frame?: string) => window.open(`/present/${ctl.fileId}?page=${ctl.pageId}${frame ? `&frame=${frame}` : ''}`, '_blank', 'noopener');
  const start = page.startFrame && ctl.store.get(page.startFrame) ? page.startFrame : frames[0]?.id;
  return (
    <div className={'panel-body' + (ctl.canEdit ? '' : ' readonly')}>
      <Section title="Flow">
        <div className="row">
          <span className="label-cell">Starts at</span>
          <Select label="Starting frame" value={start ?? ''} options={frames.map((f) => [f.id, f.name ?? f.id] as [string, string])} onChange={(v) => ctl.setProps([page.id], { startFrame: v })} />
        </div>
        <button className="primary" onClick={() => present(sel.length === 1 && frames.some((f) => f.id === sel[0].id) ? sel[0].id : start)} disabled={!frames.length}>▶ Present</button>
      </Section>
      {sel.length === 1 ? (() => {
        const b = sel[0];
        const n = b.node;
        const click = n.onClick ?? null;
        let top = b;
        while (top.parent) top = top.parent;
        const targets = frames.filter((f) => f.id !== top.id);
        const action: InteractionAction | 'none' = click ? click.action ?? 'navigate' : 'none';
        const put = (c: Interaction | null) => ctl.setProps([b.id], { onClick: c });
        const needsFrame = action === 'navigate' || action === 'overlay';
        return (
          <Section title="On click">
            <div className="row">
              <span className="label-cell">Action</span>
              <Select label="Action" value={action} options={ACTIONS} onChange={(v) => {
                if (v === 'none') return put(null);
                const next: Interaction = { transition: 'dissolve', duration: 300, ...(click ?? {}), to: click?.to ?? '', action: v === 'navigate' ? undefined : v };
                if (v === 'overlay') { next.position = click?.position ?? 'center'; next.closeOutside = click?.closeOutside ?? true; if (next.transition === 'smart') next.transition = 'dissolve'; }
                else { delete next.position; delete next.closeOutside; delete next.backdrop; }
                if (v !== 'url') delete next.url;
                if (!(v === 'navigate' || v === 'overlay')) next.to = '';
                else if (!next.to || !targets.some((f) => f.id === next.to)) next.to = targets[0]?.id ?? '';
                put(next);
              }} />
            </div>
            {click && needsFrame && (
              <div className="row">
                <span className="label-cell">{action === 'overlay' ? 'Frame' : 'Go to'}</span>
                <Select label={action === 'overlay' ? 'Overlay frame' : 'Go to frame'} value={click.to || ''} options={targets.map((f) => [f.id, f.name ?? f.id] as [string, string])} onChange={(v) => put({ ...click, to: v })} />
              </div>
            )}
            {click && action === 'overlay' && (
              <>
                <div className="row"><span className="label-cell">Position</span><Select label="Overlay position" value={click.position ?? 'center'} options={POSITIONS} onChange={(v) => put({ ...click, position: v })} /></div>
                <label className="check"><input type="checkbox" checked={click.closeOutside !== false} onChange={(e) => put({ ...click, closeOutside: e.target.checked ? true : false })} /> Close when clicking outside</label>
                <label className="check"><input type="checkbox" checked={!!click.backdrop} onChange={(e) => { const next = { ...click }; if (e.target.checked) next.backdrop = '#00000066'; else delete next.backdrop; put(next); }} /> Dim behind it</label>
                {click.backdrop && (
                  <div className="row"><span className="label-cell">Backdrop</span>
                    <input type="color" aria-label="Backdrop colour" value={click.backdrop.slice(0, 7)} onChange={(e) => put({ ...click, backdrop: e.target.value + (click.backdrop!.slice(7) || '66') })} />
                    <NumberField label="%" title="Backdrop opacity (%)" value={Math.round(parseInt(click.backdrop.slice(7) || 'ff', 16) / 2.55)} min={0} max={100} onChange={(v) => put({ ...click, backdrop: click.backdrop!.slice(0, 7) + Math.round(Math.max(0, Math.min(100, v)) * 2.55).toString(16).padStart(2, '0') })} />
                  </div>
                )}
              </>
            )}
            {click && action === 'url' && <UrlField value={click.url ?? ''} onChange={(url) => { const next = { ...click }; if (url) next.url = url; else delete next.url; put(next); }} />}
            {click && (needsFrame) && (
              <>
                <div className="row"><span className="label-cell">Animation</span><Select label="Animation" value={click.transition} options={action === 'overlay' ? OVERLAY_TRANSITIONS : TRANSITIONS} onChange={(t) => put({ ...click, transition: t })} /></div>
                {click.transition !== 'instant' && <NumberField label="ms" title="Duration (milliseconds)" value={click.duration ?? 300} min={0} max={5000} step={50} onChange={(d) => put({ ...click, duration: d })} />}
                {click.transition === 'smart' && <p className="muted small">Layers with the same name in both frames move, resize, fade and change colour; the rest fade in or out.</p>}
              </>
            )}
            {needsFrame && !targets.length && <p className="muted small">Add another top-level frame on this page to link to.</p>}
          </Section>
        );
      })() : <p className="muted small pad">Select a layer to choose what clicking it does in the presentation: go to a frame, open an overlay, go back, or open a web address.</p>}
    </div>
  );
}


/** A web address for the prototype to open, kept as typed until it's a valid one. */
function UrlField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const ok = !text.trim() || PROTOTYPE_URL.test(text.trim());
  return (
    <div className="row">
      <span className="label-cell">Address</span>
      <input aria-label="Web address" placeholder="https://…" value={text} aria-invalid={!ok} onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (ok) onChange(text.trim()); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && ok) onChange(text.trim()); }} />
    </div>
  );
}
