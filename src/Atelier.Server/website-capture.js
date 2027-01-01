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
