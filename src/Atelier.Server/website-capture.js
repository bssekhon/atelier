// Runs inside a web page (in the server's headless browser) and describes what's on screen: a tree of boxes, texts,
// images and "shots" (things to photograph: SVG, canvas, video, iframes, icon glyphs) with their positions in page
// coordinates and the styles Atelier can draw. Elements are keyed by their DOM path, so the same element can be found
// again at another window width. It reads the page and changes nothing.
(async () => {
  const MAX_NODES = 3000, MAX_DEPTH = 40, MAX_HEIGHT = 20000;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'HEAD', 'TITLE', 'BR', 'WBR', 'SOURCE', 'TRACK', 'PARAM', 'AREA', 'MAP', 'DIALOG']);
  const SHOT = new Set(['SVG', 'CANVAS', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED', 'MATH']);
  const INLINE = new Set(['A', 'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'SMALL', 'MARK', 'CODE', 'SUB', 'SUP', 'ABBR', 'TIME', 'LABEL', 'BR', 'Q', 'S', 'CITE', 'DFN', 'KBD', 'VAR', 'BDI', 'BDO', 'DATA', 'FONT', 'INS', 'DEL', 'WBR']);
  const OVERLAY = /(^|[-_\s])(cookie|consent|gdpr|onetrust|cc-window|cmp|truste|osano|usercentrics)/i;
  const sx = window.scrollX, sy = window.scrollY;
  let count = 0, truncated = false;

  const visible = (cs) => cs.display !== 'none' && cs.visibility !== 'hidden' && cs.visibility !== 'collapse' && parseFloat(cs.opacity) > 0.01;
  const rectOf = (r) => ({ x: Math.round((r.left + sx) * 100) / 100, y: Math.round((r.top + sy) * 100) / 100, w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100 });
  const px = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const clear = (c) => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c) || c === 'rgba(0, 0, 0, 0)';
  const pua = (t) => /[\uE000-\uF8FF]/.test(t) || /[\u{F0000}-\u{FFFFD}]/u.test(t);
  const iconFont = (cs) => /icon|awesome|material symbols|material icons|glyph|feather|bootstrap-icons/i.test(cs.fontFamily);

  function font(cs) {
    const fam = (cs.fontFamily.split(',')[0] || '').trim().replace(/^["']|["']$/g, '');
    return {
      family: fam, stack: cs.fontFamily, size: px(cs.fontSize), weight: parseInt(cs.fontWeight, 10) || 400, italic: cs.fontStyle === 'italic',
      lh: cs.lineHeight === 'normal' ? null : px(cs.lineHeight), ls: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing),
      color: cs.color, align: cs.textAlign, transform: cs.textTransform, decoration: cs.textDecorationLine,
    };
  }

  function box(cs, el, r) {
    const b = {};
    if (!clear(cs.backgroundColor)) b.bg = cs.backgroundColor;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      const url = /url\(["']?([^"')]+)["']?\)/.exec(cs.backgroundImage);
      if (url) { b.bgImg = new URL(url[1], document.baseURI).href; b.bgSize = cs.backgroundSize; b.bgPos = cs.backgroundPosition; }
      else if (/gradient\(/.test(cs.backgroundImage)) b.gradient = cs.backgroundImage;
    }
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => ({ s, w: px(cs[`border${s}Width`]), c: cs[`border${s}Color`], st: cs[`border${s}Style`] }))
      .filter((x) => x.w > 0 && x.st !== 'none' && x.st !== 'hidden' && !clear(x.c));
    if (sides.length) b.borders = sides.map((x) => ({ side: x.s.toLowerCase(), w: x.w, color: x.c }));
    const radii = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => {
      const v = cs[`border${c}Radius`];
      return v.endsWith('%') ? (parseFloat(v) / 100) * Math.min(r.width, r.height) : px(v);
    });
    const radius = Math.max(...radii);
    if (radius > 0) b.radius = Math.min(radius, Math.min(r.width, r.height) / 2);
    if (cs.boxShadow && cs.boxShadow !== 'none') b.shadow = cs.boxShadow;
    if (parseFloat(cs.opacity) < 0.999) b.opacity = parseFloat(cs.opacity);
    if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && el !== document.body && el !== document.documentElement) b.clip = true;
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') b.blend = cs.mixBlendMode;
    const pos = cs.position;
    if (pos === 'absolute' || pos === 'fixed') b.abs = pos;
    if (pos === 'sticky') b.sticky = true;
    b.pad = [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)];
    if (/flex|grid/.test(cs.display)) {
      b.flex = {
        display: cs.display, dir: cs.flexDirection, wrap: cs.flexWrap, gap: px(cs.columnGap), rowGap: px(cs.rowGap),
        justify: cs.justifyContent, align: cs.alignItems, cols: cs.gridTemplateColumns,
      };
    }
    return b;
  }

  /** The element's own text box when its content is only text and inline elements. */
  function textLeaf(el) {
    let text = false;
    for (const c of el.childNodes) {
      if (c.nodeType === 3) { if (c.textContent.trim()) text = true; continue; }
      if (c.nodeType !== 1) continue;
      if (!INLINE.has(c.tagName)) return false;
      const cs = getComputedStyle(c);
      if (!visible(cs)) continue;
      if (/block|flex|grid|table/.test(cs.display) && cs.display !== 'inline-block') return false;
      if (!clear(cs.backgroundColor) || px(cs.borderBottomWidth) > 0 && !/underline/.test(cs.textDecorationLine) && cs.display === 'inline-block') return false;
      if (c.querySelector('img,svg,canvas,video,iframe')) return false;
      if (c.textContent.trim()) text = true;
    }
    return text;
  }

  /** Where an element's text goes: its content box across (so it wraps as it does here), its lines' extent down. */
  function contentRect(el, cs) {
    const b = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    const left = b.left + px(cs.borderLeftWidth) + px(cs.paddingLeft), right = b.right - px(cs.borderRightWidth) - px(cs.paddingRight);
    const inline = cs.display === 'inline' || cs.display === 'inline-block' && (cs.width === 'auto' || /fit|max-content/.test(cs.width));
    const x = inline || r.width === 0 ? r.left : Math.min(left, r.left), w = inline || r.width === 0 ? r.width : Math.max(right, r.right) - x;
    const top = r.height > 0 ? r.top : b.top + px(cs.paddingTop), h = r.height > 0 ? r.height : b.height;
    return { left: x, top, width: Math.max(1, w), height: Math.max(1, h), right: x + w, bottom: top + h };
  }

  function textNode(el, cs, path, rect, text) {
    const f = font(cs);
    const t = (text ?? el.innerText ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!t) return null;
    if (pua(t) || iconFont(cs) && t.length <= 3) return { k: 'shot', p: path, ...rectOf(rect), name: 'icon' };
    count++;
    const n = { k: 'text', p: path, ...rectOf(rect), text: t.slice(0, 5000), font: f };
    if (el.closest && el.closest('a[href]')) n.href = el.closest('a[href]').href;
    return n;
  }

  function nameOf(el) {
    const id = el.id && el.id.length < 40 ? '#' + el.id : '';
    const cls = [...el.classList].filter((c) => c.length < 30 && !/^(js-|is-|has-|active|show|open|d-|col-|row$|flex|grid$|container$|w-|h-|p[xytblr]?-|m[xytblr]?-)/.test(c)).slice(0, 2).map((c) => '.' + c).join('');
    return el.tagName.toLowerCase() + (id || cls);
  }

  function walk(el, path, depth) {
    if (count >= MAX_NODES || depth > MAX_DEPTH) { truncated = true; return null; }
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return null;
    const r = el.getBoundingClientRect();
    if (r.top + sy > MAX_HEIGHT) { truncated = true; return null; }
    if ((cs.position === 'fixed' || cs.position === 'sticky' || el.getAttribute('role') === 'dialog') && OVERLAY.test(`${el.id} ${el.className}`)) return null;
    const self = visible(cs);
    const role = el.getAttribute('role') || '';
    const base = { p: path, tag: tag.toLowerCase(), name: nameOf(el), ...rectOf(r) };
    if (role) base.role = role;
    if (r.width < 0.5 || r.height < 0.5) {
      // No size of its own (floats, display: contents): its children still show.
      if (cs.overflowX !== 'visible' && cs.display !== 'contents') return null;
      const kids = children(el, path, depth);
      return kids.length ? { k: 'group', ...base, children: kids } : null;
    }
    if (!self) return null;
    if (SHOT.has(tag)) {
      count++;
      // An inline SVG Atelier can draw exactly becomes vectors; anything else is photographed.
      if (tag === 'SVG') { const v = vectorOf(el, r); if (v) return { k: 'vector', ...base, ...v, ...(parseFloat(cs.opacity) < 0.999 ? { opacity: parseFloat(cs.opacity) } : {}) }; }
      if (tag === 'VIDEO' && el.poster) return { k: 'img', ...base, src: new URL(el.poster, document.baseURI).href, fit: 'fill', ...box(cs, el, r) };
      return { k: 'shot', ...base, ...box(cs, el, r) };
    }
    if (tag === 'IMG' || tag === 'INPUT' && el.type === 'image') {
      count++;
      const src = el.currentSrc || el.src || '';
      if (!src || r.width < 4 && r.height < 4) return null;   // tracking pixels
      const svg = /\.svg(\?|#|$)/i.test(src) || src.startsWith('data:image/svg');
      const fit = cs.objectFit === 'contain' || cs.objectFit === 'scale-down' ? 'fit' : 'fill';
      return { k: svg ? 'shot' : 'img', ...base, src, alt: el.alt || '', fit, ...box(cs, el, r) };
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      count++;
      const n = { k: 'box', ...base, ...box(cs, el, r), children: [] };
      if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'range' || el.type === 'color' || el.type === 'file') return { k: 'shot', ...base };
      const value = tag === 'SELECT' ? (el.selectedOptions[0]?.text ?? '') : (el.value || el.placeholder || '');
      if (value && el.type !== 'hidden' && el.type !== 'password') {
        const pad = n.pad;
        const f = font(cs);
        if (!el.value && el.placeholder) f.color = getComputedStyle(el, '::placeholder').color || f.color;
        count++;
        n.children.push({ k: 'text', p: path + '#v', x: n.x + pad[3], y: n.y + pad[0], w: Math.max(1, n.w - pad[1] - pad[3]), h: Math.max(1, n.h - pad[0] - pad[2]),
          text: value.slice(0, 500), font: f, placeholder: !el.value });
      }
      return n;
    }
    count++;
    const n = { k: 'box', ...base, ...box(cs, el, r) };
    if (el.tagName === 'A' && el.href) n.href = el.href;
    if (textLeaf(el)) {
      const t = textNode(el, cs, path + '#t', contentRect(el, cs), el.innerText);
      const plain = !n.bg && !n.borders && !n.shadow && !n.bgImg && !n.gradient && !n.radius && !n.clip && !n.opacity;
      // A plain block of text is one text layer, as wide as the block (so it wraps the same way).
      if (t && plain && t.k === 'text' && !n.abs) { t.p = path; t.name = n.name; t.tag = n.tag; if (n.href) t.href = n.href; return t; }
      n.children = t ? [t] : [];
      return n;
    }
    n.children = children(el, path, depth);
    return n;
  }

  function children(el, path, depth) {
    const out = [];
    let i = 0, ti = 0;
    const cs = getComputedStyle(el);
    for (const c of el.childNodes) {
      if (c.nodeType === 1) {
        const tag = c.tagName.toUpperCase();
        const p = `${path}/${tag.toLowerCase()}${i++}`;
        const n = c.shadowRoot && !SHOT.has(tag) ? walkShadow(c, p, depth + 1) : walk(c, p, depth + 1);
        if (n) out.push(n);
      } else if (c.nodeType === 3 && c.textContent.trim()) {
        // Loose text beside block elements: its own text layer, styled like the parent.
        const range = document.createRange();
        range.selectNodeContents(c);
        const r = range.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) { const t = textNode(el, cs, `${path}#t${ti++}`, r, c.textContent); if (t) out.push(t); }
      }
    }
    return out;
  }

  // ---- inline SVG → vector shapes, in the SVG's own box (CSS pixels). Null when it can't be drawn exactly (gradients,
  // patterns, masks, clip paths, filters, markers, dashes, <use>, text, images), so the element is photographed instead.
  const SVG_SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
  const SVG_PLAIN = new Set(['svg', 'g', 'title', 'desc', 'metadata', 'defs', 'style', ...SVG_SHAPES]);
  function vectorOf(svg, box) {
    const all = [...svg.querySelectorAll('*')];
    if (all.length > 400) return null;
    const live = all.filter((e) => !e.closest('defs, symbol, clipPath, mask, pattern, marker'));
    if (live.some((e) => !SVG_PLAIN.has(e.tagName.toLowerCase()))) return null;
    // Definitions (gradients, clip paths…) only matter when something uses them: checked per shape below.
    const base = new DOMMatrix().translate(-box.left, -box.top);
    const shapes = [];
    let chars = 0;
    for (const e of live) {
      if (!SVG_SHAPES.has(e.tagName.toLowerCase())) continue;
      const cs = getComputedStyle(e);
      if (!visible(cs)) continue;
      if (cs.clipPath !== 'none' || cs.mask !== 'none' && cs.mask !== '' || cs.filter !== 'none' || cs.markerStart !== 'none' || cs.markerMid !== 'none' || cs.markerEnd !== 'none') return null;
      for (let a = e.parentElement; a && a !== svg; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (acs.clipPath !== 'none' || acs.mask !== 'none' && acs.mask !== '' || acs.filter !== 'none') return null;
      }
      const fill = cs.fill, stroke = cs.stroke;
      if (/url\(/.test(fill) || /url\(/.test(stroke)) return null;
      const sw = px(cs.strokeWidth);
      const hasStroke = stroke !== 'none' && !clear(stroke) && sw > 0 && parseFloat(cs.strokeOpacity) > 0;
      if (hasStroke && cs.strokeDasharray && cs.strokeDasharray !== 'none') return null;
      const hasFill = fill !== 'none' && !clear(fill) && parseFloat(cs.fillOpacity) > 0;
      if (!hasFill && !hasStroke) continue;
      const raw = shapeData(e);
      if (raw == null) return null;
      const ctm = e.getScreenCTM();
      if (!ctm) return null;
      const m = base.multiply(ctm);
      let segs;
      try { segs = parseD(raw); } catch { return null; }
      if (!segs.length) continue;
      const d = segs.map((g) => {
        if (g.t === 'Z') return 'Z';
        const P = (x, y) => { const q = m.transformPoint(new DOMPoint(x, y)); return `${rd(q.x)} ${rd(q.y)}`; };
        return g.t === 'C' ? `C${P(g.x1, g.y1)} ${P(g.x2, g.y2)} ${P(g.x, g.y)}` : `${g.t}${P(g.x, g.y)}`;
      }).join('');
      chars += d.length;
      if (chars > 200000 || shapes.length > 60) return null;
      let op = parseFloat(cs.opacity);
      for (let a = e.parentElement; a && a !== svg; a = a.parentElement) op *= parseFloat(getComputedStyle(a).opacity);
      shapes.push({
        d, rule: cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', op: Math.round(op * 1000) / 1000,
        fill: hasFill ? fill : null, fo: parseFloat(cs.fillOpacity),
        stroke: hasStroke ? stroke : null, so: parseFloat(cs.strokeOpacity),
        sw: hasStroke ? Math.round(sw * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * 100) / 100 : 0,
        cap: cs.strokeLinecap, join: cs.strokeLinejoin,
      });
    }
    return shapes.length ? { shapes } : null;
  }
  const rd = (v) => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? '0' : String(r); };
  const L = (e, a) => { const v = e[a]?.baseVal; return v ? v.value : 0; };
  /** A basic shape as path data (in its own user units). */
  function shapeData(e) {
    const t = e.tagName.toLowerCase();
    if (t === 'path') return e.getAttribute('d') || '';
    if (t === 'line') return `M${L(e, 'x1')} ${L(e, 'y1')}L${L(e, 'x2')} ${L(e, 'y2')}`;
    if (t === 'polyline' || t === 'polygon') {
      const pts = [...e.points].map((p) => `${p.x} ${p.y}`);
      return pts.length ? 'M' + pts.join('L') + (t === 'polygon' ? 'Z' : '') : '';
    }
    if (t === 'circle' || t === 'ellipse') {
      const cx = L(e, 'cx'), cy = L(e, 'cy'), rx = t === 'circle' ? L(e, 'r') : L(e, 'rx'), ry = t === 'circle' ? L(e, 'r') : L(e, 'ry');
      if (!(rx > 0 && ry > 0)) return '';
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    if (t === 'rect') {
      const x = L(e, 'x'), y = L(e, 'y'), w = L(e, 'width'), h = L(e, 'height');
      if (!(w > 0 && h > 0)) return '';
      let rx = e.hasAttribute('rx') ? L(e, 'rx') : e.hasAttribute('ry') ? L(e, 'ry') : 0, ry = e.hasAttribute('ry') ? L(e, 'ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`
        + `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    return null;
  }
  /** Path data → absolute moves, lines, cubics and closes (the same rules as the editor's path parser). */
  function parseD(d) {
    const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
    const out = [];
    let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, lastC = null, lastQ = null;
    const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
    const num = () => { skip(); NUM.lastIndex = i; const m = NUM.exec(d); if (!m) throw new Error('number'); i = NUM.lastIndex; return parseFloat(m[0]); };
    const flag = () => { skip(); const c = d[i++]; if (c !== '0' && c !== '1') throw new Error('flag'); return +c; };
    for (;;) {
      skip();
      if (i >= d.length) break;
      if (/[A-Za-z]/.test(d[i])) cmd = d[i++]; else if (!cmd) throw new Error('command');
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? cx : 0, oy = rel ? cy : 0;
      switch (C) {
        case 'M': cx = ox + num(); cy = oy + num(); sx = cx; sy = cy; out.push({ t: 'M', x: cx, y: cy }); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; break;
        case 'L': cx = ox + num(); cy = oy + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break;
        case 'H': cx = ox + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break;
        case 'V': cy = oy + num(); out.push({ t: 'L', x: cx, y: cy }); lastC = lastQ = null; break;
        case 'C': { const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(); cx = ox + num(); cy = oy + num();
          out.push({ t: 'C', x1, y1, x2, y2, x: cx, y: cy }); lastC = { x: x2, y: y2 }; lastQ = null; break; }
        case 'S': { const x1 = lastC ? 2 * cx - lastC.x : cx, y1 = lastC ? 2 * cy - lastC.y : cy, x2 = ox + num(), y2 = oy + num(); cx = ox + num(); cy = oy + num();
          out.push({ t: 'C', x1, y1, x2, y2, x: cx, y: cy }); lastC = { x: x2, y: y2 }; lastQ = null; break; }
        case 'Q': case 'T': {
          let qx, qy;
          if (C === 'Q') { qx = ox + num(); qy = oy + num(); } else { qx = lastQ ? 2 * cx - lastQ.x : cx; qy = lastQ ? 2 * cy - lastQ.y : cy; }
          const x = ox + num(), y = oy + num();
          out.push({ t: 'C', x1: cx + (2 / 3) * (qx - cx), y1: cy + (2 / 3) * (qy - cy), x2: x + (2 / 3) * (qx - x), y2: y + (2 / 3) * (qy - y), x, y });
          cx = x; cy = y; lastQ = { x: qx, y: qy }; lastC = null; break;
        }
        case 'A': { const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), x = ox + num(), y = oy + num();
          out.push(...arc(cx, cy, rx, ry, rot, large, sweep, x, y)); cx = x; cy = y; lastC = lastQ = null; break; }
        case 'Z': out.push({ t: 'Z' }); cx = sx; cy = sy; lastC = lastQ = null; cmd = ''; break;
        default: throw new Error('command');
      }
      if (out.length > 50000) throw new Error('long');
    }
    return out;
  }
  function arc(x1, y1, rx, ry, rotDeg, large, sweep, x2, y2) {
    if (x1 === x2 && y1 === y2) return [];
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) return [{ t: 'L', x: x2, y: y2 }];
    const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
    const sign = large === sweep ? -1 : 1;
    const nm = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const co = sign * Math.sqrt(Math.max(0, nm / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9), step = dt / n, k = (4 / 3) * Math.tan(step / 4), out = [];
    const at = (t) => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
    const dv = (t) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
    for (let j = 0; j < n; j++) {
      const a = t1 + j * step, b = a + step, p0 = at(a), p1 = at(b), d0 = dv(a), d1 = dv(b);
      out.push({ t: 'C', x1: p0.x + k * d0.x, y1: p0.y + k * d0.y, x2: p1.x - k * d1.x, y2: p1.y - k * d1.y, x: j === n - 1 ? x2 : p1.x, y: j === n - 1 ? y2 : p1.y });
    }
    return out;
  }

  function walkShadow(host, path, depth) {
    const n = walk(host, path, depth);
    if (!n || n.k !== 'box') return n;
    const kids = [];
    let i = 0;
    for (const c of host.shadowRoot.children) { const k = walk(c, `${path}/~${i++}`, depth + 1); if (k) kids.push(k); }
    if (kids.length) n.children = [...(n.children ?? []), ...kids];
    return n;
  }

  // Fonts the page declares (same-origin style sheets only; others can't be read from script).
  const fonts = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const scan = (list) => {
      for (const rule of list) {
        if (rule.type === CSSRule.FONT_FACE_RULE) {
          const s = rule.style;
          const srcs = [...s.getPropertyValue('src').matchAll(/url\(["']?([^"')]+)["']?\)\s*(?:format\(["']?([\w-]+)["']?\))?/g)]
            .map((m) => ({ url: new URL(m[1], sheet.href || document.baseURI).href, format: m[2] || '' }));
          fonts.push({ family: s.getPropertyValue('font-family').replace(/["']/g, '').trim(), weight: s.getPropertyValue('font-weight') || '400', style: s.getPropertyValue('font-style') || 'normal', src: srcs });
        } else if (rule.cssRules) scan(rule.cssRules);
      }
    };
    scan(rules);
  }

  const body = document.body;
  const bcs = getComputedStyle(body), hcs = getComputedStyle(document.documentElement);
  const root = { k: 'box', p: 'body', tag: 'body', name: 'body', x: 0, y: 0, w: document.documentElement.clientWidth, h: 0, children: children(body, 'body', 0) };
  const height = Math.min(MAX_HEIGHT, Math.max(body.scrollHeight, document.documentElement.scrollHeight));
  root.h = height;
  const links = [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, nav: !!a.closest('header,nav,[role=navigation],[role=banner]'), text: (a.innerText || '').trim().slice(0, 80) }));
  return {
    url: location.href, title: document.title, lang: document.documentElement.lang || '', width: document.documentElement.clientWidth, height,
    bg: !clear(bcs.backgroundColor) ? bcs.backgroundColor : !clear(hcs.backgroundColor) ? hcs.backgroundColor : 'rgb(255, 255, 255)',
    root, fonts, links, truncated, count,
  };
})()
