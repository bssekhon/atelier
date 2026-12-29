import { useState } from 'react';
import { between } from '../doc/fractional';
import { DNode, newId, Op, ROOT, SHARED } from '../doc/model';
import { Dialog } from '../pages/Users';
import type { EditorCtl } from './controller';
import { ColorField } from './controls';

/** Collections of variables (colours, numbers, strings) with a column per mode, like Light and Dark. */
export function VariablesDialog({ ctl, onClose }: { ctl: EditorCtl; onClose: () => void }) {
  const cols = ctl.store.collections();
  const [current, setCurrent] = useState<string | null>(cols[0]?.id ?? null);
  const col = current ? ctl.store.get(current) : undefined;
  const vars = col ? ctl.store.children(col.id).filter((v) => v.type === 'variable') : [];
  const modes = col?.modeList ?? [];
  const sites = ctl.store.sites();
  // Which values the table shows and edits: the shared ones, or one site's overrides (starting on the current page's site).
  const [part, setPart] = useState<string>(() => (ctl.currentPart() !== SHARED && ctl.store.site(ctl.currentPart()) ? ctl.currentPart() : SHARED));
  const siteNode = part === SHARED ? undefined : ctl.store.site(part);
  const ro = !ctl.mayChange(SHARED);
  const roValues = siteNode ? !ctl.mayChange(part) : ro;
  const roShape = ro || !!siteNode;

  const addCollection = () => {
    const id = newId();
    const mode = { id: newId(), name: 'Default' };
    const name = cols.length ? `Collection ${cols.length + 1}` : 'Tokens';
    if (ctl.change([{ op: 'create', node: { id, type: 'collection', parent: ROOT, key: between(ctl.store.children(ROOT).at(-1)?.key ?? null, null), name, modeList: [mode] } }])) setCurrent(id);
  };
  const addVar = (kind: 'color' | 'number' | 'string') => {
    if (!col) return;
    const values = Object.fromEntries(modes.map((m) => [m.id, kind === 'color' ? '#0d99ff' : kind === 'number' ? 8 : 'Text']));
    const base = kind === 'color' ? 'color' : kind === 'number' ? 'size' : 'text';
    let i = 1; while (vars.some((v) => v.name === `${base}-${i}`)) i++;
    ctl.change([{ op: 'create', node: { id: newId(), type: 'variable', parent: col.id, key: between(vars.at(-1)?.key ?? null, null), name: `${base}-${i}`, kind, values } }]);
  };
  const addMode = () => {
    if (!col) return;
    const m = { id: newId(), name: `Mode ${modes.length + 1}` };
    const ops: Op[] = [{ op: 'set', id: col.id, props: { modeList: [...modes, m] } }];
    // New modes start as a copy of the first.
    for (const v of vars) ops.push({ op: 'set', id: v.id, props: { values: { ...v.values, [m.id]: v.values?.[modes[0]?.id ?? ''] } } });
    ctl.change(ops);
  };
  const renameMode = (id: string, name: string) => col && ctl.change([{ op: 'set', id: col.id, props: { modeList: modes.map((m) => (m.id === id ? { ...m, name } : m)) } }]);
  const deleteMode = (id: string) => {
    if (!col || modes.length < 2) return;
    if (!confirm('Delete this mode and its values?')) return;
    const ops: Op[] = [{ op: 'set', id: col.id, props: { modeList: modes.filter((m) => m.id !== id) } }];
    for (const v of vars) { const values = { ...v.values }; delete values[id]; ops.push({ op: 'set', id: v.id, props: { values } }); }
    ctl.change(ops);
  };
  const setValue = (v: DNode, mode: string, value: unknown) => {
    if (siteNode) {
      const tokens = { ...(siteNode.tokens ?? {}) };
      tokens[v.id] = { ...(tokens[v.id] ?? {}), [mode]: value };
      ctl.change([{ op: 'set', id: siteNode.id, props: { tokens } }]);
    } else ctl.change([{ op: 'set', id: v.id, props: { values: { ...v.values, [mode]: value } } }]);
  };
  const resetValue = (v: DNode, mode: string) => {
    if (!siteNode) return;
    const tokens = { ...(siteNode.tokens ?? {}) };
    const own = { ...(tokens[v.id] ?? {}) };
    delete own[mode];
    if (Object.keys(own).length) tokens[v.id] = own; else delete tokens[v.id];
    ctl.change([{ op: 'set', id: siteNode.id, props: { tokens: Object.keys(tokens).length ? tokens : null } }]);
  };
  const valueOf = (v: DNode, mode: string) => siteNode?.tokens?.[v.id]?.[mode] ?? v.values?.[mode];
  const isOwn = (v: DNode, mode: string) => siteNode?.tokens?.[v.id]?.[mode] !== undefined;
  const setSiteMode = (modeId: string) => {
    if (!siteNode || !col) return;
    const m = { ...(siteNode.modes ?? {}) };
    if (modeId) m[col.id] = modeId; else delete m[col.id];
    ctl.change([{ op: 'set', id: siteNode.id, props: { modes: Object.keys(m).length ? m : null } }]);
  };
  const usage = (varId: string) => [...ctl.store.nodes.values()].filter((n) => Object.values(n.vars ?? {}).includes(varId)).length;

  return (
    <Dialog title="Variables" onClose={onClose} wide>
      {sites.length > 0 && (
        <div className="row vars-part" role="radiogroup" aria-label="Values for">
          <span className="muted small">Values for</span>
          {[SHARED, ...sites.map((x) => x.siteKey!)].map((k) => (
            <button key={k} role="radio" aria-checked={part === k} className={part === k ? 'on' : ''} onClick={() => setPart(k)}>{k === SHARED ? 'Shared' : ctl.partName(k)}{k !== SHARED && Object.keys(ctl.store.site(k)?.tokens ?? {}).length ? ' •' : ''}</button>
          ))}
          {siteNode && <span className="muted small">Values in bold are {ctl.partName(part)}'s own; the rest come from Shared. {roValues ? '' : '↺ goes back to the shared value.'}</span>}
        </div>
      )}
      <div className="vars">
        <nav className="vars-cols" aria-label="Collections">
          {cols.map((c) => <button key={c.id} className={c.id === current ? 'on' : ''} onClick={() => setCurrent(c.id)}>{c.name}</button>)}
          {!roShape && <button className="muted" onClick={addCollection}>＋ Collection</button>}
        </nav>
        <div className="vars-main">
          {!col ? <p className="muted">No variables yet. {ro ? '' : 'Add a collection to start, for example colours with Light and Dark modes.'}</p> : (
            <>
              <div className="row">
                <input className="title-input" aria-label="Collection name" defaultValue={col.name} key={col.id} disabled={roShape} onBlur={(e) => e.target.value.trim() && e.target.value !== col.name && ctl.change([{ op: 'set', id: col.id, props: { name: e.target.value.trim() } }])} onKeyDown={(e) => e.stopPropagation()} />
                <div className="grow" />
                {!ro && !siteNode && <button className="danger" onClick={() => { if (confirm(`Delete "${col.name}" and its ${vars.length} variables? Layers using them keep their last colours and sizes.`)) { ctl.change([{ op: 'delete', id: col.id }]); setCurrent(null); } }}>Delete collection</button>}
              </div>
              {siteNode && modes.length > 1 && (
                <label className="row small">{ctl.partName(part)} uses mode
                  <select value={siteNode.modes?.[col.id] ?? ''} disabled={roValues} onChange={(e) => setSiteMode(e.target.value)}>
                    <option value="">{modes[0].name} (the first)</option>
                    {modes.slice(1).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>
              )}
              <div className="vars-table-wrap">
                <table className="table vars-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      {modes.map((m) => (
                        <th key={m.id}>
                          <input className="mode-name" aria-label="Mode name" defaultValue={m.name} disabled={roShape} onBlur={(e) => e.target.value.trim() && e.target.value !== m.name && renameMode(m.id, e.target.value.trim())} onKeyDown={(e) => e.stopPropagation()} />
                          {!roShape && modes.length > 1 && <button className="icon tiny" title="Delete mode" aria-label={`Delete mode ${m.name}`} onClick={() => deleteMode(m.id)}>✕</button>}
                        </th>
                      ))}
                      <th>{!roShape && <button className="icon" title="Add mode" aria-label="Add mode" onClick={addMode}>＋</button>}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vars.map((v) => (
                      <tr key={v.id}>
                        <td>
                          <span className="muted small" aria-label={v.kind}>{v.kind === 'color' ? '●' : v.kind === 'number' ? '#' : 'T'}</span>{' '}
                          <input className="var-name" aria-label="Variable name" defaultValue={v.name} disabled={roShape} onBlur={(e) => e.target.value.trim() && e.target.value !== v.name && ctl.change([{ op: 'set', id: v.id, props: { name: e.target.value.trim() } }])} onKeyDown={(e) => e.stopPropagation()} />
                        </td>
                        {modes.map((m) => (
                          <td key={m.id} className={siteNode ? (isOwn(v, m.id) ? 'own' : 'inherited') : ''}>
                            {v.kind === 'color' ? (roValues ? <span className="swatch-ro"><span className="swatch" style={{ background: String(valueOf(v, m.id) ?? '#000') }} />{String(valueOf(v, m.id) ?? '')}</span>
                              : <ColorField label={`${v.name} ${m.name}`} value={String(valueOf(v, m.id) ?? '#000000')} onChange={(c) => setValue(v, m.id, c)} />)
                              : <input aria-label={`${v.name} ${m.name}`} type={v.kind === 'number' ? 'number' : 'text'} defaultValue={String(valueOf(v, m.id) ?? '')} key={part + String(valueOf(v, m.id))} disabled={roValues}
                                  onBlur={(e) => { const val = v.kind === 'number' ? Number(e.target.value) || 0 : e.target.value; if (val !== valueOf(v, m.id)) setValue(v, m.id, val); }} onKeyDown={(e) => e.stopPropagation()} />}
                            {siteNode && isOwn(v, m.id) && !roValues && <button className="icon tiny" title="Use the shared value" aria-label={`Use the shared value for ${v.name} ${m.name}`} onClick={() => resetValue(v, m.id)}>↺</button>}
                          </td>
                        ))}
                        <td className="row-actions">
                          <span className="muted small" title="Layers using this variable">{usage(v.id) || ''}</span>
                          {!roShape && <button className="icon tiny" title="Delete variable" aria-label={`Delete ${v.name}`} onClick={() => ctl.change([{ op: 'delete', id: v.id }])}>✕</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!roShape && <div className="row"><button onClick={() => addVar('color')}>＋ Colour</button><button onClick={() => addVar('number')}>＋ Number</button><button onClick={() => addVar('string')}>＋ Text</button></div>}
              <p className="muted small">Bind a variable with the ◇ button next to a fill, stroke, radius, gap or font size. Choose a mode for a frame under “Variable modes” in the Design tab; layers inside follow it.</p>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
