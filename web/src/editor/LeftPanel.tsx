import { useEffect, useState } from 'react';
import type { DNode, Op } from '../doc/model';
import { nBetween } from '../doc/fractional';
import { canContain, SHARED } from '../doc/model';
import type { EditorCtl } from './controller';

const ICON: Record<string, string> = { frame: '#', rect: '▭', ellipse: '◯', vector: '✒', text: 'T', image: '🖼', component: '❖', instance: '◇', page: '▤' };

export function LeftPanel({ ctl }: { ctl: EditorCtl }) {
  const [tab, setTab] = useState<'layers' | 'assets'>('layers');
  return (
    <aside className="left-panel" aria-label="Pages and layers">
      <Pages ctl={ctl} />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'layers'} className={tab === 'layers' ? 'on' : ''} onClick={() => setTab('layers')}>Layers</button>
        <button role="tab" aria-selected={tab === 'assets'} className={tab === 'assets' ? 'on' : ''} onClick={() => setTab('assets')}>Assets</button>
      </div>
      {tab === 'layers' ? <Layers ctl={ctl} /> : <Assets ctl={ctl} />}
    </aside>
  );
}

function Pages({ ctl }: { ctl: EditorCtl }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const pages = ctl.store.pages();
  const fileSites = ctl.store.sites();
  // Groups: the shared design system, then each site of the file (and pages naming a site that isn't in the file).
  const parts = [SHARED, ...fileSites.map((s) => s.siteKey!), ...pages.map((p) => p.site).filter((k): k is string => !!k && !fileSites.some((s) => s.siteKey === k))]
    .filter((k, i, a) => a.indexOf(k) === i);
  const multi = parts.length > 1;
  const addable = ctl.sites.filter((s) => !fileSites.some((f) => f.siteKey === s.key) && ctl.mayChange(s.key));
  const row = (p: DNode) => (
    <li key={p.id} role="option" aria-selected={p.id === ctl.pageId} className={'page-row' + (p.id === ctl.pageId ? ' on' : '') + (multi ? ' indent' : '')} onClick={() => ctl.setPage(p.id)} onDoubleClick={() => ctl.mayChange(ctl.partOf(p.id)) && !p.library && setRenaming(p.id)}>
      {renaming === p.id ? <Rename value={p.name ?? ''} onDone={(v) => { setRenaming(null); if (v && v !== p.name) ctl.setProps([p.id], { name: v }); }} /> : <span className="grow" title={p.library ? `Components from ${p.library.name} (approved version ${p.library.version}), read only here. Libraries in the Assets panel updates them.` : undefined}>{p.library ? '📚 ' : ''}{p.name}</span>}
      {ctl.mayChange(ctl.partOf(p.id)) && pages.length > 1 && !p.library && <button className="icon tiny hover-only" title="Delete page" aria-label={`Delete page ${p.name}`} onClick={(e) => { e.stopPropagation(); ctl.deletePage(p.id); }}>✕</button>}
    </li>
  );
  return (
    <div className="pages">
      <div className="section-head">
        <h3>Pages</h3>
        {ctl.canEdit && !multi && ctl.mayChange(SHARED) && <button className="icon" title="Add page" aria-label="Add page" onClick={() => ctl.addPage()}>＋</button>}
        {ctl.canEdit && addable.length > 0 && <button className="icon" title="Add a site to this file" aria-label="Add site" aria-expanded={adding} onClick={() => setAdding(!adding)}>⊕</button>}
      </div>
      {adding && (
        <div className="add-site" role="menu" aria-label="Add a site">
          <p className="muted small">Add a site: it gets its own pages, and can override token values. Shared components stay shared.</p>
          {addable.map((s) => <button key={s.key} role="menuitem" className="left" onClick={() => { setAdding(false); ctl.addSite(s); }}>{s.name} <span className="muted small">{s.key}</span></button>)}
        </div>
      )}
      <ul role="listbox" aria-label="Pages">
        {parts.map((part) => {
          const list = pages.filter((p) => (p.site || SHARED) === part);
          const can = ctl.mayChange(part);
          return [
            multi && (
              <li key={'part-' + part} className="part-head" role="presentation">
                <span className="grow" title={part === SHARED ? 'Components and tokens every site uses' : `Pages of ${ctl.partName(part)}`}>{part === SHARED ? 'Shared design system' : ctl.partName(part)}</span>
                {ctl.draft?.changes.some((c) => c.part === part) && <span className="dot-draft" title="Draft changes not approved yet" aria-label="Has draft changes">●</span>}
                {!can && ctl.canEdit && <span title="You can look but not change this part" aria-label="View only">🔒</span>}
                {can && <button className="icon tiny" title={`Add a page to ${part === SHARED ? 'the shared design system' : ctl.partName(part)}`} aria-label={`Add page to ${ctl.partName(part)}`} onClick={() => ctl.addPage(part === SHARED ? undefined : part)}>＋</button>}
                {can && part !== SHARED && <button className="icon tiny hover-only" title="Remove this site from the file" aria-label={`Remove ${ctl.partName(part)}`} onClick={() => ctl.removeSite(part)}>✕</button>}
              </li>
            ),
            ...list.map(row),
          ];
        })}
      </ul>
    </div>
  );
}

function Rename({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <input className="rename" autoFocus value={v} aria-label="Name" onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v.trim())} onClick={(e) => e.stopPropagation()}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') onDone(v.trim()); if (e.key === 'Escape') onDone(value); }} onFocus={(e) => e.target.select()} />;
}

type DropAt = { id: string; where: 'before' | 'after' | 'inside' } | null;

function Layers({ ctl }: { ctl: EditorCtl }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropAt>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Open the parents of whatever is selected on the canvas.
  useEffect(() => {
    const need = ctl.realSelection().flatMap((id) => ctl.store.ancestors(id).map((a) => a.id));
    if (need.some((id) => !open.has(id))) setOpen(new Set([...open, ...need]));
  }, [ctl.selection.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => { const s = new Set(open); if (s.has(id)) s.delete(id); else s.add(id); setOpen(s); };
  const click = (e: React.MouseEvent, id: string) => {
    if (e.shiftKey || e.metaKey || e.ctrlKey) ctl.select(ctl.selection.includes(id) ? ctl.selection.filter((s) => s !== id) : [...ctl.selection, id]);
    else ctl.select([id]);
  };
  const doDrop = () => {
    if (!drop || !dragging || drop.id === dragging) return;
    const moving = ctl.selection.includes(dragging) ? ctl.topSelection() : [dragging];
    const target = ctl.store.get(drop.id)!;
    let parent: DNode, lo: string | null, hi: string | null;
    // Layers list top to bottom = front to back, so "before" in the list means after in key order.
    if (drop.where === 'inside') { parent = target; const kids = ctl.store.children(target.id).filter((k) => !moving.includes(k.id)); lo = kids[kids.length - 1]?.key ?? null; hi = null; }
    else {
      parent = ctl.store.get(target.parent)!;
      const kids = ctl.store.children(parent.id).filter((k) => !moving.includes(k.id));
      const i = kids.findIndex((k) => k.id === target.id);
      if (drop.where === 'before') { lo = kids[i].key!; hi = kids[i + 1]?.key ?? null; } else { lo = kids[i - 1]?.key ?? null; hi = kids[i].key!; }
    }
    if (moving.some((m) => m === parent.id || ctl.store.isAncestor(m, parent.id))) return;
    if (!moving.every((m) => canContain(parent.type, ctl.store.get(m)!.type))) return;
    const ordered = [...moving].sort((a, b) => (ctl.store.get(a)!.key! < ctl.store.get(b)!.key! ? -1 : 1));
    const keys = nBetween(lo, hi, ordered.length);
    const ops: Op[] = [];
    const po = ctl.parentOrigin(parent.id);
    ordered.forEach((m, i) => {
      const b = ctl.box(m);
      ops.push({ op: 'move', id: m, parent: parent.id, key: keys[i] });
      if (b && ctl.store.get(m)!.parent !== parent.id) ops.push({ op: 'set', id: m, props: { x: Math.round(b.x - po.x), y: Math.round(b.y - po.y) } });
    });
    ctl.change(ops);
  };

  const row = (n: DNode, depth: number): React.ReactNode => {
    const kids = n.type === 'instance' ? [] : ctl.store.children(n.id);
    const isOpen = open.has(n.id);
    const selected = ctl.selection.includes(n.id) || ctl.selection.some((s) => s.startsWith(n.id + '/'));
    const hidden = n.visible === false;
    return (
      <li key={n.id} role="treeitem" aria-selected={selected} aria-expanded={kids.length ? isOpen : undefined}>
        <div className={`layer-row${selected ? ' on' : ''}${hidden ? ' hidden' : ''}${drop?.id === n.id ? ' drop-' + drop.where : ''}${n.type === 'component' || n.type === 'instance' ? ' comp' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={ctl.canEdit && renaming !== n.id}
          onDragStart={(e) => { setDragging(n.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.id); }}
          onDragEnd={() => { setDragging(null); setDrop(null); }}
          onDragOver={(e) => {
            if (!dragging) return;
            e.preventDefault();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const y = (e.clientY - r.top) / r.height;
            const container = n.type === 'frame' || n.type === 'component';
            setDrop({ id: n.id, where: container && y > 0.3 && y < 0.7 ? 'inside' : y < 0.5 ? 'before' : 'after' });
          }}
          onDrop={(e) => { e.preventDefault(); doDrop(); setDrop(null); setDragging(null); }}
          onClick={(e) => click(e, n.id)} onDoubleClick={() => ctl.canEdit && setRenaming(n.id)}
          onMouseEnter={() => { ctl.hover = n.id; ctl.redraw(); }} onMouseLeave={() => { ctl.hover = null; ctl.redraw(); }}>
          {kids.length ? <button className="caret" aria-label={isOpen ? 'Collapse' : 'Expand'} onClick={(e) => { e.stopPropagation(); toggle(n.id); }}>{isOpen ? '▾' : '▸'}</button> : <span className="caret" />}
          <span className="layer-icon" aria-hidden>{n.mask === true ? '◐' : n.type === 'frame' && (n.layout === 'row' || n.layout === 'column') ? (n.layout === 'row' ? '⫼' : '☰') : ICON[n.type]}</span>
          {renaming === n.id ? <Rename value={n.name ?? ''} onDone={(v) => { setRenaming(null); if (v && v !== n.name) ctl.setProps([n.id], { name: v }); }} /> : <span className="layer-name">{n.name || n.type}</span>}
          {ctl.canEdit && <>
            <button className={'icon tiny' + (n.locked ? '' : ' hover-only')} title={n.locked ? 'Unlock' : 'Lock'} aria-label={n.locked ? `Unlock ${n.name}` : `Lock ${n.name}`} onClick={(e) => { e.stopPropagation(); ctl.setProps([n.id], { locked: n.locked ? null : true }); }}>{n.locked ? '🔒' : '🔓'}</button>
            <button className={'icon tiny' + (hidden ? '' : ' hover-only')} title={hidden ? 'Show' : 'Hide'} aria-label={hidden ? `Show ${n.name}` : `Hide ${n.name}`} onClick={(e) => { e.stopPropagation(); ctl.setProps([n.id], { visible: hidden ? null : false }); }}>{hidden ? '◌' : '●'}</button>
          </>}
        </div>
        {kids.length > 0 && isOpen && <ul role="group">{[...kids].reverse().map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };
  const top = ctl.store.children(ctl.pageId);
  return (
    <div className="layers">
      {top.length === 0 ? <p className="muted small pad">Nothing on this page yet. Pick a tool in the top bar and draw.</p> : <ul role="tree" aria-label="Layers">{[...top].reverse().map((n) => row(n, 0))}</ul>}
    </div>
  );
}

function Assets({ ctl }: { ctl: EditorCtl }) {
  const [q, setQ] = useState('');
  const comps = [...ctl.store.nodes.values()].filter((n) => n.type === 'component' && (n.name ?? '').toLowerCase().includes(q.toLowerCase()));
  const byPage = new Map<string, DNode[]>();
  for (const c of comps) { const p = ctl.store.pageOf(c.id)?.id ?? ''; byPage.set(p, [...(byPage.get(p) ?? []), c]); }
  const lib = ctl.library;
  return (
    <div className="assets">
      {ctl.canEdit && !ctl.approvedView && (
        <div className="libraries-row">
          <button className="small" onClick={() => ctl.openLibraries()} title="Use components and variables from other files">📚 Libraries{ctl.libraryUpdates.length ? <span className="count" title="Updates available">{ctl.libraryUpdates.length}</span> : null}</button>
          <span className="muted small">{ctl.linked.length ? ctl.linked.map((l) => l.name).join(', ') : 'none used'}</span>
        </div>
      )}
      <div className="library-box">
        <div className="small"><strong>Library</strong>{' '}
          {lib?.version ? <span className="muted">v{lib.version} · {lib.components} component{lib.components === 1 ? '' : 's'} · {lib.publishedBy} · {lib.publishedUtc ? new Date(lib.publishedUtc).toLocaleString() : ''}</span> : <span className="muted">not published yet</span>}
        </div>
        {lib?.version ? <p className="muted small">Built from approved version {lib.approvedVersion ?? '?'}{ctl.draft && lib.approvedVersion !== undefined && ctl.draft.approved.number > lib.approvedVersion ? ` · approved version ${ctl.draft.approved.number} isn't published yet` : ''}.</p> : null}
        <p className="muted small">The library makes the <strong>approved</strong> components and variables (shared and per site) available to Keystone and other tools that connect over MCP. Draft changes are never published.</p>
        {ctl.canApprove && !ctl.approvedView ? <button className="primary" disabled={ctl.publishing} onClick={() => void ctl.publishLibrary()}>{ctl.publishing ? 'Publishing…' : 'Publish approved version'}</button>
          : ctl.canEdit ? <p className="small">An approver publishes when they approve your review.</p> : null}
      </div>
      <input type="search" className="search" placeholder="Search components" aria-label="Search components" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      {comps.length === 0 && <p className="muted small pad">No components yet. Select a frame and press Ctrl+Alt+K (or use “Create component” in the toolbar).</p>}
      {[...byPage].map(([pageId, list]) => (
        <div key={pageId}>
          <h4 className="muted small pad">{ctl.store.get(pageId)?.name}</h4>
          <ul>
            {list.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')).map((c) => (
              <li key={c.id} className="asset-row" draggable={ctl.canEdit} title={c.description || 'Drag onto the canvas, or click to add'}
                onDragStart={(e) => { e.dataTransfer.setData('application/x-atelier-component', c.id); e.dataTransfer.effectAllowed = 'copy'; }}>
                <button className="grow left" onClick={() => ctl.createInstance(c.id)} disabled={!ctl.canEdit}>❖ {c.name}</button>
                <button className="icon tiny" title="Go to main component" aria-label={`Go to ${c.name}`} onClick={() => ctl.reveal(c.id)}>↗</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
