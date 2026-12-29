import { useEffect, useRef } from 'react';
import { DEFAULT_FONT } from '../doc/layout';
import type { EditorCtl } from './controller';

/** Editing a text layer in place: a textarea over the layer, styled like it, that writes as you type. */
export function TextEditor({ ctl, id }: { ctl: EditorCtl; id: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const started = useRef(false);
  const b = ctl.box(id);
  useEffect(() => {
    ctl.store.begin();
    started.current = true;
    const t = ref.current!;
    t.focus();
    t.select();
    return () => {
      ctl.store.end();
      const n = ctl.box(id)?.node;
      // A text layer left empty is removed (as when you click with the text tool and type nothing).
      if (n && !(n.text ?? '').trim() && ctl.isReal(id) && ctl.store.get(id)) ctl.store.change([{ op: 'delete', id }]);
    };
  }, [ctl, id]);
  if (!b) return null;
  const n = b.node;
  const z = ctl.camera.zoom;
  const p = ctl.toScreen(b.x, b.y);
  const finish = () => { ctl.editingText = null; ctl.emit(); ctl.redraw(); };
  const auto = (n.textSize ?? 'auto-width') === 'auto-width';
  return (
    <textarea ref={ref} className="text-editor" aria-label="Text" spellCheck={false} value={n.text ?? ''}
      style={{
        left: p.x, top: p.y, width: auto ? Math.max(20, b.w * z + 40) : b.w * z, height: Math.max(b.h, b.lineHeight ?? 20) * z + 4,
        font: `${n.italic ? 'italic ' : ''}${n.fontWeight ?? 400} ${(n.fontSize ?? 16) * z}px ${n.fontFamily || DEFAULT_FONT}`,
        lineHeight: `${(b.lineHeight ?? 20) * z}px`, letterSpacing: `${(n.letterSpacing ?? 0) * z}px`, color: n.fill?.color ?? '#000', textAlign: n.textAlign ?? 'left',
        whiteSpace: auto ? 'pre' : 'pre-wrap',
      }}
      onChange={(e) => ctl.setProps([id], { text: e.target.value })}
      onBlur={finish}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); finish(); } }} />
  );
}
