// Brand fonts: faces Admins upload. Their @font-face rules come from /api/fonts.css (same origin, so the CSP needs no change).
// Text is measured on a canvas, which only uses a face once the browser has it: when the faces arrive, text is measured again.
import { DEFAULT_FONT } from './layout';

export interface BrandFont { id: string; family: string; weight: number; style: 'normal' | 'italic'; format: string; bytes: number; uploadedBy: string; createdUtc: string }

let faces: BrandFont[] = [];
/** Goes up each time brand fonts finish loading (layouts keyed on it measure text again). */
export let fontsRevision = 0;
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

export const brandFonts = () => faces;
export const brandFamilies = () => [...new Set(faces.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
export function onFontsChanged(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** The value a text layer stores for a brand family: the family first, then the system font as a fallback. */
export const familyValue = (family: string) => `"${family}", ${DEFAULT_FONT}`;
/** The brand family a font-family value starts with, if any. */
export function brandFamilyOf(value: string | undefined): string | null {
  const m = /^"([^"]+)"/.exec(value ?? '');
  return m && faces.some((f) => f.family === m[1]) ? m[1] : null;
}

/** Fetches the list and the CSS and waits for every face, then tells layouts to measure again. Safe to call repeatedly. */
export function loadBrandFonts(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    try {
      const r = await fetch('/api/fonts', { credentials: 'same-origin' });
      if (!r.ok) return;
      faces = await r.json();
      let link = document.getElementById('atelier-fonts') as HTMLLinkElement | null;
      if (!link) { link = document.createElement('link'); link.id = 'atelier-fonts'; link.rel = 'stylesheet'; document.head.appendChild(link); }
      await new Promise<void>((done) => { link!.onload = () => done(); link!.onerror = () => done(); link!.href = `/api/fonts.css?v=${Date.now()}`; });
      await Promise.all(faces.map((f) => document.fonts.load(`${f.style === 'italic' ? 'italic ' : ''}${f.weight} 16px "${f.family}"`).catch(() => [])));
    } catch { /* fonts are nice to have: system fonts stand in */ }
    fontsRevision++;
    for (const l of listeners) l();
  })();
  return loading;
}

/** For code export: the @font-face rules for brand families the CSS uses, pointing at files saved next to it. */
export function fontFaceCss(css: string): string {
  const used = faces.filter((f) => css.includes(`"${f.family}"`));
  if (!used.length) return '';
  const rules = used.map((f) => `@font-face { font-family: "${f.family}"; src: url("fonts/${fontFileName(f)}") format("${f.format}"); font-weight: ${f.weight}; font-style: ${f.style}; font-display: swap; }`);
  return `/* Brand fonts: download the files from Atelier (Fonts) into a fonts folder next to this CSS. */\n${rules.join('\n')}\n\n`;
}

const EXT: Record<string, string> = { woff2: '.woff2', woff: '.woff', truetype: '.ttf', opentype: '.otf' };
export const fontFileName = (f: BrandFont) => `${f.family.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${f.weight}${f.style === 'italic' ? '-italic' : ''}${EXT[f.format] ?? ''}`;
