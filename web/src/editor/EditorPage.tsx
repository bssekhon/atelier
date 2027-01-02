import { useEffect, useMemo, useReducer, useState } from 'react';
import { api, canEdit, DesignFile, Project, User } from '../api';
import { linkProps, navigate } from '../router';
import { initials } from '../pages/Dashboard';
import { Canvas, isTyping } from './Canvas';
import { EditorCtl, Tool } from './controller';
import { LeftPanel } from './LeftPanel';
import { DesignPanel } from './DesignPanel';
import { PrototypePanel } from './PrototypePanel';
import { ChecksPanel } from './Checks';
import { AssistantPanel } from './Assistant';
import { deletePoint, endPathEdit, importSvg, penFinish, startPathEdit } from './vectors';
import { CommentsPanel, openCount } from './Comments';
import { LibrariesDialog, LibraryBanner } from './Libraries';
import { CodePanel } from './CodePanel';
import { VariablesDialog } from './Variables';
import { ReviewDialog, summary } from './ReviewDialog';
import { FigmaSource, FigmaUpdateDialog } from './Figma';
import { Bell } from '../components/Bell';
import { hasLayout } from '../doc/layout';

const TOOLS: [Tool, string, string, string][] = [
  ['select', '➤', 'Move', 'V'], ['frame', '#', 'Frame', 'F'], ['rect', '▭', 'Rectangle', 'R'], ['ellipse', '◯', 'Ellipse', 'O'], ['pen', '✒', 'Pen', 'P'], ['text', 'T', 'Text', 'T'], ['hand', '✋', 'Hand', 'H'], ['comment', '💬', 'Comment', 'C'],
];

export function EditorPage({ fileId, me }: { fileId: string; me: User }) {
  const ctl = useMemo(() => new EditorCtl(fileId, me), [fileId, me]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [file, setFile] = useState<DesignFile | null>(null);
  const [error, setError] = useState('');
  const [vars, setVars] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [review, setReview] = useState(false);
  const [figmaUpdate, setFigmaUpdate] = useState(false);
  useEffect(() => ctl.subscribe(rerender), [ctl]);
  useEffect(() => () => ctl.dispose(), [ctl]);
  // Handy from the browser console (and for automated checks): window.atelier.store.nodes, .selection, …
  useEffect(() => { (window as unknown as { atelier: EditorCtl }).atelier = ctl; }, [ctl]);
  // The Checks tab's count: worked out a moment after edits stop (the panel itself works it out when it's open).
  const revision = ctl.store.revision;
  useEffect(() => {
    if (!ctl.loaded) return;
    const t = window.setTimeout(() => { const before = ctl.checkCount; ctl.checks(); if (ctl.checkCount !== before) ctl.emit(); }, 1500);
    return () => window.clearTimeout(t);
  }, [ctl, revision, ctl.loaded]);
  useEffect(() => { api.file(fileId).then((f) => { setFile(f); document.title = `${f.name} · Atelier`; }, (e) => setError(e.message)); }, [fileId]);
  const [project, setProject] = useState<Project | null>(null);
  useEffect(() => {
    if (!file?.projectId) { setProject(null); return; }
    api.projects().then((list) => setProject(list.find((x) => x.id === file.projectId) ?? null), () => {});
  }, [file?.projectId]);
  useKeyboard(ctl);
  useClipboard(ctl);

  if (error) return <div className="loading"><p className="error">{error}</p><a {...linkProps('/')}>Back to files</a></div>;
  const figmaSource = ctl.store.get('root')?.figma as FigmaSource | undefined;
  const rename = async () => {
    if (!file || !ctl.canEdit) return;
    const name = prompt('File name', file.name)?.trim();
    if (name && name !== file.name) { try { const f = await api.renameFile(file.id, name); setFile(f); document.title = `${f.name} · Atelier`; } catch (e) { ctl.toast((e as Error).message); } }
  };
  const pickImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp';
    input.onchange = () => { const f = input.files?.[0]; if (f) void ctl.addImage(f); };
    input.click();
  };
  const status = ctl.sync.status;
  const unsaved = ctl.store.pending.length + (ctl.store.outbox.length ? 1 : 0);

  return (
    <div className="editor">
      <header className="editor-top">
        <a className="brand" {...linkProps(project ? `/projects/${project.id}` : '/')} title={project ? `Back to ${project.name}` : 'All files'}><span className="logo" aria-hidden>◆</span></a>
        <div className="toolbar" role="toolbar" aria-label="Tools">
          {TOOLS.filter(([t]) => ctl.canEdit || t === 'select' || t === 'hand' || t === 'comment').map(([t, icon, label, key]) => (
            <button key={t} className={'tool' + (ctl.tool === t ? ' on' : '')} title={`${label} (${key})`} aria-label={label} aria-pressed={ctl.tool === t} onClick={() => ctl.setTool(t)}>{icon}</button>
          ))}
          {ctl.canEdit && <>
            <button className="tool" title="Image" aria-label="Add image" onClick={pickImage}>🖼</button>
            <span className="sep" />
            <button className="tool" title="Create component (Ctrl+Alt+K)" aria-label="Create component" disabled={!ctl.realSelection().length} onClick={() => ctl.createComponent()}>❖</button>
            <button className="tool" title="Auto layout (Shift+A)" aria-label="Auto layout" disabled={!ctl.realSelection().length} onClick={() => ctl.autoLayout()}>⫼</button>
            <span className="sep" />
            <button className="tool" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!ctl.store.canUndo()} onClick={() => ctl.store.undo()}>↶</button>
            <button className="tool" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!ctl.store.canRedo()} onClick={() => ctl.store.redo()}>↷</button>
          </>}
        </div>
        <div className="file-title">
          {project && <><a className="proj-crumb" {...linkProps(`/projects/${project.id}`)} title={project.private ? 'Private project' : 'Project'}>{project.private ? '🔒 ' : ''}{project.name}</a><span className="crumb-sep" aria-hidden>/</span></>}
          <button className="link-plain" onClick={rename} title={ctl.canEdit ? 'Rename' : undefined}>{file?.name ?? '…'}</button>
          {ctl.approvedView
            ? <span className="badge approved" title={ctl.versionNumber !== null ? 'An approved version from the history' : 'What viewers, the present view and Keystone see'}>{ctl.versionNumber !== null ? `Version ${ctl.versionNumber} from the history` : `Approved version${ctl.sync.approved !== null ? ` ${ctl.sync.approved}` : ''}`} · view only</span>
            : <DraftChip ctl={ctl} onReview={() => setReview(true)} />}
          {ctl.approvedView && canEdit(me) && <a className="small" href={`/files/${fileId}`}>Back to the draft</a>}
          <a className="small" href={`/files/${fileId}/history`} onClick={(e) => { e.preventDefault(); navigate(`/files/${fileId}/history`); }} title="Every approved version">History</a>
          {figmaSource && <a className="small" href={figmaSource.url} target="_blank" rel="noreferrer" title={`Imported from Figma (${figmaSource.name}, version ${figmaSource.version})`}>Figma ↗</a>}
          {figmaSource && !ctl.approvedView && ctl.canEdit && <a className="small" href="#figma-update" onClick={(e) => { e.preventDefault(); setFigmaUpdate(true); }} title="Read the Figma file again and update this file's Figma layers">Update from Figma</a>}
        </div>
        <div className="grow" />
        <div className="bp-switch" role="group" aria-label="Breakpoint" title="Design at another screen width: frames marked Responsive take that width, and layout changes inside them apply at that width only">
          <button className={!ctl.store.breakpoint ? 'on' : ''} aria-pressed={!ctl.store.breakpoint} aria-label="Desktop" title="Desktop: the base design" onClick={() => ctl.setBreakpoint(null)}><BpIcon id="desktop" /><span className="bp-name">Desktop</span></button>
          {ctl.breakpoints.map((b) => <button key={b.id} className={ctl.store.breakpoint?.id === b.id ? 'on' : ''} aria-pressed={ctl.store.breakpoint?.id === b.id} aria-label={b.name} onClick={() => ctl.setBreakpoint(b.id)} title={`${b.name}: up to ${b.maxWidth}px wide (shown at ${b.width}px)`}><BpIcon id={b.id} /><span className="bp-name">{b.name}</span></button>)}
        </div>
        <Bell me={me} dark />
        <div className="peers" aria-label="People here">
          {[...ctl.sync.peers.values()].map((p) => (
            <button key={p.connectionId} className="avatar" style={{ background: p.color }} title={`${p.name}${p.presence?.page ? ` · ${ctl.store.get(p.presence.page)?.name ?? ''}` : ''} (click to go to them)`}
              onClick={() => { if (p.presence?.page) ctl.setPage(p.presence.page); const c = p.presence?.cursor; if (c) ctl.setCamera({ ...ctl.camera, x: c.x - ctl.viewport.w / 2 / ctl.camera.zoom, y: c.y - ctl.viewport.h / 2 / ctl.camera.zoom }); }}>
              {initials(p)}
            </button>
          ))}
          <span className="avatar me" style={{ background: me.color }} title={`You (${me.fullName || me.userName})`}>{initials(me)}</span>
        </div>
        <span className={'status ' + status} title={status === 'live' ? (unsaved ? 'Saving…' : 'All changes saved') : status === 'connecting' ? 'Connecting…' : 'Offline: changes will be sent when the connection is back'} aria-live="polite">
          {status === 'live' ? (unsaved ? 'Saving…' : 'Saved') : status === 'connecting' ? 'Connecting…' : 'Offline'}
        </span>
        {!ctl.approvedView && <>
          <a className="button" href={`/reviews?file=${fileId}`} onClick={(e) => { e.preventDefault(); navigate(`/reviews?file=${fileId}`); }} title="Reviews of this file">
            Reviews{ctl.draft?.openReviews.length ? <span className="count">{ctl.draft.openReviews.length}</span> : null}
          </a>
          <button className="primary" disabled={!ctl.changedParts().length} onClick={() => setReview(true)} title={ctl.changedParts().length ? 'Share your draft changes with approvers' : 'No draft changes of yours to review'}>Ask for review</button>
        </>}
        {!ctl.approvedView && ctl.canEdit && <button className={assistant ? 'on' : ''} aria-pressed={assistant} onClick={() => setAssistant((a) => !a)} title="Describe a change and the assistant proposes it">✦ Assistant</button>}
        <button onClick={() => setVars(true)}>Variables</button>
        <select className="zoom" aria-label="Zoom" value="" onChange={(e) => { const v = e.target.value; if (v === 'fit') ctl.fit(); else if (v === 'sel') ctl.zoomToSelection(); else if (v) ctl.zoomAt(ctl.viewport.w / 2, ctl.viewport.h / 2, +v); e.target.value = ''; }}>
          <option value="">{Math.round(ctl.camera.zoom * 100)}%</option>
          <option value="fit">Zoom to fit (Shift+1)</option>
          <option value="sel">Zoom to selection (Shift+2)</option>
          <option value="0.5">50%</option><option value="1">100% (Shift+0)</option><option value="2">200%</option>
        </select>
        <button title="Present this page" onClick={() => window.open(`/present/${fileId}?page=${ctl.pageId}${ctl.approvedView ? '&version=approved' : ''}${ctl.selection.length === 1 && ctl.store.get(ctl.selection[0])?.parent === ctl.pageId ? `&frame=${ctl.selection[0]}` : ''}`, '_blank', 'noopener')}>▶ Present</button>
      </header>
      <div className="editor-body">
        <LeftPanel ctl={ctl} />
        <main className="canvas-area">
          {!ctl.loaded && <div className="canvas-loading">{status === 'offline' ? "Can't reach the server. Retrying…" : 'Opening…'}</div>}
          <LibraryBanner ctl={ctl} />
          <Canvas ctl={ctl} />
          {assistant && <AssistantPanel ctl={ctl} onClose={() => setAssistant(false)} />}
        </main>
        <aside className="right-panel" aria-label="Properties">
          <div className="tabs" role="tablist">
            {(['design', 'prototype', 'code', 'checks', 'comments'] as const).map((t) => <button key={t} role="tab" aria-selected={ctl.tab === t} className={ctl.tab === t ? 'on' : ''} onClick={() => ctl.setTab(t)}
                {...(t === 'comments' ? { title: 'Comments', 'aria-label': `Comments${openCount(ctl) ? ` (${openCount(ctl)} open)` : ''}` } : {})}
                {...(t === 'checks' ? { title: 'Design checks', 'aria-label': `Checks${ctl.checkCount ? ` (${ctl.checkCount} to look at)` : ''}` } : {})}>
                {t === 'comments' ? <>💬{openCount(ctl) ? <span className="count">{openCount(ctl)}</span> : null}</>
                  : t === 'checks' ? <>Checks{ctl.checkCount ? <span className="count">{ctl.checkCount}</span> : null}</> : t[0].toUpperCase() + t.slice(1)}</button>)}
          </div>
          {ctl.tab === 'design' ? <DesignPanel ctl={ctl} /> : ctl.tab === 'prototype' ? <PrototypePanel ctl={ctl} /> : ctl.tab === 'code' ? <CodePanel ctl={ctl} /> : ctl.tab === 'checks' ? <ChecksPanel ctl={ctl} /> : <CommentsPanel ctl={ctl} />}
        </aside>
      </div>
      <div className="toasts" aria-live="polite">{ctl.toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
      {vars && <VariablesDialog ctl={ctl} onClose={() => setVars(false)} />}
      {review && <ReviewDialog ctl={ctl} onClose={() => setReview(false)} />}
      {ctl.librariesOpen && <LibrariesDialog ctl={ctl} onClose={() => { ctl.librariesOpen = false; ctl.emit(); }} />}
      {figmaUpdate && figmaSource && <FigmaUpdateDialog ctl={ctl} source={figmaSource} onClose={() => setFigmaUpdate(false)} />}
    </div>
  );
}

function useKeyboard(ctl: EditorCtl) {
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector('.backdrop')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const stop = () => e.preventDefault();
      if (mod && k === 'z') { stop(); if (e.shiftKey) ctl.store.redo(); else ctl.store.undo(); return; }
      if (mod && k === 'y') { stop(); ctl.store.redo(); return; }
      if (mod && k === 'd') { stop(); ctl.duplicate(); return; }
      if (mod && k === 'a') { stop(); selectAll(ctl); return; }
      if (mod && e.altKey && k === 'k') { stop(); ctl.createComponent(); return; }
      if (mod && e.altKey && e.code === 'KeyM') {
        // Use as mask (and back): shapes and frames only.
        stop();
        const sel = ctl.selectedBoxes().filter((b) => ['rect', 'ellipse', 'vector', 'frame'].includes(b.node.type));
        if (sel.length) ctl.setProps(sel.map((b) => b.id), { mask: sel.every((b) => b.node.mask === true) ? null : true });
        return;
      }
      if (mod && e.altKey && k === 'g') { stop(); ctl.wrap('frame', { fill: null, clip: false }); return; }
      if (mod && k === 'g' && !e.altKey) { stop(); ctl.wrap('frame', { fill: null, clip: false }); return; }
      if (mod && e.shiftKey && k === 'h') { stop(); const ids = ctl.selection; const hide = ctl.selectedBoxes().some((b) => b.node.visible !== false); ctl.setProps(ids, { visible: hide ? false : null }); return; }
      if (mod && e.shiftKey && k === 'l') { stop(); const ids = ctl.realSelection(); const lock = ids.some((id) => !ctl.store.get(id)?.locked); ctl.setProps(ids, { locked: lock ? true : null }); ctl.select([]); return; }
      if (mod && (e.key === ']' || e.key === '[')) { stop(); ctl.reorder(e.key === ']' ? 1 : -1, e.altKey || e.shiftKey); return; }
      if (mod && (e.key === '=' || e.key === '+')) { stop(); ctl.zoomAt(ctl.viewport.w / 2, ctl.viewport.h / 2, ctl.camera.zoom * 1.5); return; }
      if (mod && e.key === '-') { stop(); ctl.zoomAt(ctl.viewport.w / 2, ctl.viewport.h / 2, ctl.camera.zoom / 1.5); return; }
      if (mod) return;
      if (e.shiftKey && e.code === 'Digit1') { stop(); ctl.fit(); return; }
      if (e.shiftKey && e.code === 'Digit2') { stop(); ctl.zoomToSelection(); return; }
      if (e.shiftKey && e.code === 'Digit0') { stop(); ctl.zoomAt(ctl.viewport.w / 2, ctl.viewport.h / 2, 1); return; }
      if (e.shiftKey && k === 'a') { stop(); ctl.autoLayout(); return; }
      // The pen and point editing take Enter, Escape and Delete first.
      if (ctl.pen && (e.key === 'Enter' || e.key === 'Escape')) { stop(); penFinish(ctl); return; }
      if (ctl.pathEdit) {
        if (e.key === 'Enter' || e.key === 'Escape') { stop(); endPathEdit(ctl); return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { stop(); deletePoint(ctl); return; }
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { stop(); ctl.deleteSelection(); return; }
      if (e.key === 'Escape') {
        stop();
        if (ctl.tool !== 'select') { ctl.setTool('select'); return; }
        const parents = ctl.selectedBoxes().map((b) => b.parent).filter((p): p is NonNullable<typeof p> => !!p);
        ctl.select(parents.length ? [...new Set(parents.map((p) => p.id))] : []);
        return;
      }
      if (e.key === 'Enter') {
        stop();
        const b = ctl.selectedBoxes()[0];
        if (b?.node.type === 'vector' && ctl.canEdit) { startPathEdit(ctl, b.id); return; }
        if (b?.node.type === 'text' && ctl.canEdit) { ctl.editingText = b.id; ctl.emit(); ctl.redraw(); }
        else if (b?.children.length) ctl.select(b.children.map((c) => c.id));
        return;
      }
      if (e.key.startsWith('Arrow') && ctl.selection.length) {
        stop();
        const d = e.shiftKey ? 10 : 1;
        ctl.nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
        return;
      }
      const tool: Record<string, Tool> = { v: 'select', f: 'frame', a: 'frame', r: 'rect', o: 'ellipse', p: 'pen', t: 'text', h: 'hand', c: 'comment' };
      if (tool[k] && !e.altKey && !e.shiftKey && (ctl.canEdit || tool[k] === 'select' || tool[k] === 'hand' || tool[k] === 'comment')) { stop(); ctl.setTool(tool[k]); }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [ctl]);
}

function selectAll(ctl: EditorCtl) {
  const first = ctl.selectedBoxes()[0];
  const siblings = first?.parent ? first.parent.children : ctl.layout().top;
  ctl.select(siblings.filter((b) => b.node.visible !== false && !b.node.locked).map((b) => b.id));
}

function useClipboard(ctl: EditorCtl) {
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      if (isTyping(e) || !ctl.realSelection().length) return;
      e.preventDefault();
      ctl.copy(e.type === 'cut');
      e.clipboardData?.setData('text/plain', JSON.stringify(ctl.clipboard));
    };
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e)) return;
      e.preventDefault();
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      if (files.length) { files.forEach((f) => void ctl.addImage(f)); return; }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      // SVG markup (copied from another app or a code editor) becomes vector layers in the middle of the view.
      if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text) && ctl.canEdit) { importSvg(ctl, text, ctl.toWorld(ctl.viewport.w / 2 - 50, ctl.viewport.h / 2 - 50)); return; }
      void ctl.paste(text);
    };
    document.addEventListener('copy', copy);
    document.addEventListener('cut', copy);
    document.addEventListener('paste', paste);
    return () => { document.removeEventListener('copy', copy); document.removeEventListener('cut', copy); document.removeEventListener('paste', paste); };
  }, [ctl]);
}

export { hasLayout };

/** Where the draft stands: changes since the approved version, per part, with the site the current page belongs to. */
function DraftChip({ ctl, onReview }: { ctl: EditorCtl; onReview: () => void }) {
  const d = ctl.draft;
  const part = ctl.currentPart();
  const multi = ctl.store.sites().length > 0;
  const total = (d?.changes ?? []).reduce((n, c) => n + c.added + c.changed + c.removed, 0);
  const locked = ctl.canEdit && !ctl.mayChange(part);
  return (
    <span className="draft-chip">
      {multi && <span className={'badge part' + (locked ? ' locked' : '')} title={locked ? 'You can look at this page but not change it' : 'The part of the file this page belongs to'}>{locked ? '🔒 ' : ''}{ctl.partLabel(part)}</span>}
      <button className={'badge draft' + (total ? ' changed' : '')} onClick={onReview} disabled={!d}
        title={d ? (total ? d.changes.map((c) => `${ctl.partLabel(c.part)}: ${summary(c)}`).join('\n') : `Same as approved version ${d.approved.number}`) : 'Checking…'}>
        Draft{d ? (total ? ` · ${total} change${total === 1 ? '' : 's'}` : ` = approved v${d.approved.number}`) : ''}
      </button>
      <a className="small" href={`/files/${ctl.fileId}?version=approved`} target="_blank" rel="noopener" title="Open the approved version read-only">Approved</a>
    </span>
  );
}

/** Line icons for the breakpoint switch: a monitor, a tablet, a phone; other breakpoints get a ruler. */
function BpIcon({ id }: { id: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (id === 'desktop') return <svg {...common}><rect x="1.5" y="2.5" width="13" height="8.5" rx="1" /><path d="M6 14h4M8 11v3" /></svg>;
  if (id === 'tablet') return <svg {...common}><rect x="3" y="1.5" width="10" height="13" rx="1.5" /><path d="M7 12.2h2" /></svg>;
  if (id === 'mobile') return <svg {...common}><rect x="4.5" y="1.5" width="7" height="13" rx="1.5" /><path d="M7.2 12.2h1.6" /></svg>;
  return <svg {...common}><path d="M1.5 6h13v4h-13zM4 6v2M7 6v2.5M10 6v2M13 6v2" /></svg>;
}

