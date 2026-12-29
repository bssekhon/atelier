import type { Transition } from '../doc/model';
import type { EditorCtl } from './controller';
import { NumberField, Section, Select } from './controls';

const TRANSITIONS: [Transition, string][] = [['instant', 'Instant'], ['dissolve', 'Dissolve'], ['slide-left', 'Slide in from right'], ['slide-right', 'Slide in from left'], ['slide-up', 'Slide up'], ['slide-down', 'Slide down']];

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
        return (
          <Section title="On click">
            <div className="row">
              <span className="label-cell">Navigate to</span>
              <Select label="Navigate to" value={click?.to ?? 'none'} options={[['none', 'Nothing'], ...targets.map((f) => [f.id, f.name ?? f.id] as [string, string])]}
                onChange={(v) => ctl.setProps([b.id], { onClick: v === 'none' ? null : { transition: 'dissolve', duration: 300, ...(click ?? {}), to: v } })} />
            </div>
            {click && (
              <>
                <div className="row"><span className="label-cell">Animation</span><Select label="Animation" value={click.transition} options={TRANSITIONS} onChange={(t) => ctl.setProps([b.id], { onClick: { ...click, transition: t } })} /></div>
                {click.transition !== 'instant' && <NumberField label="ms" title="Duration (milliseconds)" value={click.duration ?? 300} min={0} max={5000} step={50} onChange={(d) => ctl.setProps([b.id], { onClick: { ...click, duration: d } })} />}
              </>
            )}
            {!targets.length && <p className="muted small">Add another top-level frame on this page to link to.</p>}
          </Section>
        );
      })() : <p className="muted small pad">Select a layer to make it go to another frame when clicked in the presentation.</p>}
    </div>
  );
}

