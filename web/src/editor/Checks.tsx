// The Checks tab: design checks on the base design, grouped, with a way to each layer and fixes that bind variables.
import { useMemo, useState } from 'react';
import { CHECK_LABELS, CheckIssue, CheckKind } from '../doc/checks';
import type { EditorCtl } from './controller';

const ORDER: CheckKind[] = ['contrast', 'small-text', 'colour', 'size', 'empty-image'];
const ABOUT: Record<CheckKind, string> = {
  contrast: 'Text needs 4.5:1 against what\'s behind it (3:1 at 24px, or 18.7px bold). Text over pictures and gradients isn\'t judged.',
  'small-text': 'Below 12px is hard to read for many people.',
  colour: 'Colours that aren\'t bound to the file\'s colour variables. "Use" binds ones that already have a variable\'s value.',
  size: 'Text sizes, gaps and corner radii that aren\'t bound to number variables (named like "Text size/…", "Space/…", "Radius/…").',
  'empty-image': 'Image layers with no picture yet (images marked as fixed decoration aren\'t listed).',
};

export function ChecksPanel({ ctl }: { ctl: EditorCtl }) {
  const issues = ctl.checks();
  const [open, setOpen] = useState<CheckKind | null | undefined>(undefined);   // undefined: the first group
  const [page, setPage] = useState<'all' | 'this'>('all');
  const shown = useMemo(() => (page === 'this' ? issues.filter((i) => i.pageId === ctl.pageId) : issues), [issues, page, ctl.pageId]);
  const groups = ORDER.map((k) => [k, shown.filter((i) => i.kind === k)] as const).filter(([, list]) => list.length);
  const fixable = (list: readonly CheckIssue[]) => list.filter((i) => i.fix && i.nodeId);
  const fix = (list: readonly CheckIssue[]) => {
    const n = ctl.fixChecks([...list]);
    ctl.toast(n ? `Bound ${n} layer${n === 1 ? '' : 's'} to variables. Undo with Ctrl+Z.` : "Nothing could be fixed here (they may be in a part you can't change).");
  };
  const pageName = (id: string) => ctl.store.get(id)?.name ?? 'Page';

  return (
    <div className="panel-body checks">
      <div className="checks-head">
        <strong>{shown.length ? `${shown.length} to look at` : 'No problems found'}</strong>
        <select aria-label="Which pages" value={page} onChange={(e) => setPage(e.target.value as 'all' | 'this')}>
          <option value="all">All pages</option><option value="this">This page</option>
        </select>
      </div>
      {!shown.length && <p className="muted small">Colours and sizes use the file's variables, text is readable, and every image has a picture. The checks look at the desktop design.</p>}
      {groups.map(([kind, list]) => {
        const fixes = fixable(list);
        const expanded = open === undefined ? kind === groups[0][0] : open === kind;
        return (
          <section key={kind} className={'check-group' + (kind === 'contrast' || kind === 'small-text' ? ' serious' : '')}>
            <div className="check-group-head">
              <button className="link" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : kind)}>{expanded ? '▾' : '▸'} {CHECK_LABELS[kind]} <span className="count">{list.length}</span></button>
              {ctl.canEdit && fixes.length > 1 && <button className="small" onClick={() => fix(fixes)}>Fix {fixes.length}</button>}
            </div>
            {expanded && <>
              <p className="muted small">{ABOUT[kind]}</p>
              <ul className="check-list">
                {list.slice(0, 200).map((i, n) => (
                  <li key={i.id + i.kind + n} className={ctl.selection.includes(i.id) ? 'on' : ''}>
                    <button className="link check-layer" onClick={() => ctl.showIssue(i)} title="Show this layer">{i.name}</button>
                    {page === 'all' && i.pageId !== ctl.pageId && <span className="muted small"> · {pageName(i.pageId)}</span>}
                    <div className="small">{i.text}</div>
                    {i.fix && i.nodeId && ctl.canEdit && <button className="small" onClick={() => fix([i])}>Use {i.fix.varName}</button>}
                  </li>
                ))}
                {list.length > 200 && <li className="muted small">and {list.length - 200} more</li>}
              </ul>
            </>}
          </section>
        );
      })}
    </div>
  );
}
