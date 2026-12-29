// Sample Atelier design: a Main Line Health homepage concept, a Find a provider page, a mobile home,
// and the components and variables they use. Run in an open Atelier file: buildMlh(window.atelier).
async function buildMlh(a) {
  const D = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const between = (lo, hi) => {
    lo = lo ?? ''; let out = '';
    for (let i = 0; ; i++) {
      const l = i < lo.length ? D.indexOf(lo[i]) : 0;
      const h = hi == null ? D.length : i < hi.length ? D.indexOf(hi[i]) : D.length;
      if (h - l > 1) return out + D[(l + h) >> 1];
      out += D[l];
      if (hi != null && h > l) hi = null;
    }
  };
  const tag = Math.random().toString(36).slice(2, 6);
  let n = 0;
  const id = () => `mlh${tag}${(++n).toString(36)}`;
  const ops = [];
  const last = {};
  const keyIn = (p) => (last[p] = between(last[p] ?? null, null));
  for (const c of a.store.children('root')) last.root = c.key > (last.root ?? '') ? c.key : last.root;

  // ---------------------------------------------------------------- variables
  const brand = id();
  const mDefault = id(), mContrast = id();
  ops.push({ op: 'create', node: { id: brand, type: 'collection', parent: 'root', key: keyIn('root'), name: 'MLH Brand', modeList: [{ id: mDefault, name: 'Default' }, { id: mContrast, name: 'High contrast' }] } });
  const V = {};
  const variable = (name, kind, def, hc) => {
    const v = id();
    V[name] = { id: v, value: def };
    ops.push({ op: 'create', node: { id: v, type: 'variable', parent: brand, key: keyIn(brand), name, kind, values: { [mDefault]: def, [mContrast]: hc } } });
  };
  variable('primary', 'color', '#00467f', '#002b52');
  variable('primary-dark', 'color', '#002f56', '#001326');
  variable('accent', 'color', '#00857c', '#005c55');
  variable('accent-soft', 'color', '#e3f3f1', '#ffffff');
  variable('urgent', 'color', '#b3261e', '#7d120c');
  variable('urgent-soft', 'color', '#fdecea', '#ffffff');
  variable('surface', 'color', '#f4f7fa', '#ffffff');
  variable('card', 'color', '#ffffff', '#ffffff');
  variable('border', 'color', '#d9e2ea', '#1b2530');
  variable('text', 'color', '#1b2530', '#000000');
  variable('text-muted', 'color', '#556575', '#1b2530');
  variable('on-primary', 'color', '#ffffff', '#ffffff');
  variable('radius', 'number', 12, 4);
  variable('radius-sm', 'number', 8, 2);

  // ---------------------------------------------------------------- node helpers
  const SERIF = 'Georgia, serif';
  const add = (type, parent, p = {}) => {
    const nid = p.id ?? id();
    const node = { id: nid, type, parent, key: keyIn(parent) };
    const vars = {};
    for (const [k, v] of Object.entries(p)) {
      if (k === 'fillVar') { node.fill = { color: V[v].value }; vars.fill = V[v].id; }
      else if (k === 'strokeVar') { node.stroke = { color: V[v[0]].value, width: v[1] }; vars.stroke = V[v[0]].id; }
      else if (k === 'radiusVar') { node.radius = V[v].value; vars.radius = V[v].id; }
      else if (k !== 'id') node[k] = v;
    }
    if (Object.keys(vars).length) node.vars = vars;
    ops.push({ op: 'create', node });
    return nid;
  };
  const frame = (parent, p = {}) => add('frame', parent, { w: 100, h: 100, ...p });
  const row = (parent, p = {}) => frame(parent, { layout: 'row', sizeX: 'hug', sizeY: 'hug', align: 'center', ...p });
  const col = (parent, p = {}) => frame(parent, { layout: 'column', sizeX: 'hug', sizeY: 'hug', ...p });
  const text = (parent, t, p = {}) => add('text', parent, { text: t, fontSize: 15, fillVar: 'text', w: 200, h: 20, ...p });
  const para = (parent, t, p = {}) => text(parent, t, { textSize: 'auto-height', sizeX: 'fill', lineHeight: 1.5, ...p });
  const inst = (parent, comp, p = {}, overrides) => add('instance', parent, { componentId: comp.id, name: comp.name, w: comp.w, h: comp.h, sizeX: comp.sizeX, sizeY: comp.sizeY, ...(overrides ? { overrides } : {}), ...p });

  // ---------------------------------------------------------------- pages
  const pages = a.store.pages();
  const pDesign = pages[0].id;
  ops.push({ op: 'set', id: pDesign, props: { name: 'Homepage concept', fill: { color: '#e9edf1' } } });
  const pComps = add('page', 'root', { name: 'Components', fill: { color: '#eef0f3' } });

  // ---------------------------------------------------------------- components
  const comps = {};
  const component = (name, x, y, p, build) => {
    const cid = add('component', pComps, { name, x, y, w: 160, h: 48, ...p });
    const parts = build(cid) || {};
    comps[name] = { id: cid, name, w: p.w ?? 160, h: p.h ?? 48, sizeX: p.sizeX, sizeY: p.sizeY, parts };
    return comps[name];
  };
  text(pComps, 'Components', { x: 0, y: -80, fontSize: 28, fontFamily: SERIF, fontWeight: 700 });
  const btn = (name, x, fill, color, stroke) => component(name, x, 0, { layout: 'row', sizeX: 'hug', sizeY: 'hug', padL: 22, padR: 22, padT: 12, padB: 12, gap: 8, align: 'center', justify: 'center', radiusVar: 'radius-sm', w: 150, h: 46, ...(fill ? { fillVar: fill } : {}), ...(stroke ? { strokeVar: [stroke, 1.5] } : {}) },
    (c) => ({ label: text(c, 'Button', { name: 'Label', fontWeight: 600, fontSize: 15, fillVar: color }) }));
  const bPrimary = btn('Button / Primary', 0, 'primary', 'on-primary');
  const bSecondary = btn('Button / Secondary', 200, 'card', 'primary', 'primary');
  const bUrgent = btn('Button / Urgent', 420, 'urgent', 'on-primary');
  const bAccent = btn('Button / Accent', 620, 'accent', 'on-primary');

  const navItem = component('Nav item', 0, 100, { layout: 'row', sizeX: 'hug', sizeY: 'hug', gap: 6, padT: 8, padB: 8, align: 'center', w: 120, h: 36 }, (c) => ({
    label: text(c, 'Nav item', { name: 'Label', fontWeight: 600, fontSize: 15 }),
    caret: text(c, '▾', { name: 'Caret', fontSize: 12, fillVar: 'text-muted' }),
  }));

  const quick = component('Quick action', 0, 180, { cmsLink: true, layout: 'column', sizeX: 'fixed', sizeY: 'hug', w: 200, h: 160, gap: 14, padL: 20, padR: 20, padT: 20, padB: 20, fillVar: 'card', strokeVar: ['border', 1], radiusVar: 'radius', shadow: { x: 0, y: 2, blur: 8, color: '#0b2a4a14' } }, (c) => {
    const icon = frame(c, { name: 'Icon', w: 44, h: 44, radius: 22, fillVar: 'accent-soft', layout: 'row', justify: 'center', align: 'center' });
    const glyph = text(icon, '✚', { name: 'Glyph', fontSize: 20, fillVar: 'accent', fontWeight: 700 });
    const label = text(c, 'Action', { name: 'Label', fontSize: 16, fontWeight: 700, textSize: 'auto-height', sizeX: 'fill' });
    const desc = para(c, 'Short description', { name: 'Description', fontSize: 13, fillVar: 'text-muted', lineHeight: 1.4 });
    return { glyph: `${icon}/${glyph}`, label, desc };
  });

  const story = component('Story card', 260, 180, { layout: 'column', sizeX: 'fixed', sizeY: 'hug', w: 420, h: 380, fillVar: 'card', radiusVar: 'radius', clip: true, strokeVar: ['border', 1] }, (c) => {
    const img = frame(c, { name: 'Photo', w: 420, h: 220, sizeX: 'fill', fill: { color: '#c9dbe8' }, layout: 'row', justify: 'center', align: 'center' });
    const imgLabel = text(img, 'Photo', { name: 'Photo label', fontSize: 13, fillVar: 'text-muted' });
    const body = col(c, { name: 'Body', sizeX: 'fill', gap: 10, padL: 24, padR: 24, padT: 20, padB: 24, w: 420 });
    const tagT = text(body, 'CATEGORY', { name: 'Tag', fontSize: 12, fontWeight: 700, letterSpacing: 1, fillVar: 'accent' });
    const title = para(body, 'Story title', { name: 'Title', fontSize: 20, fontWeight: 700, fontFamily: SERIF, lineHeight: 1.3 });
    const link = text(body, 'Read the story →', { name: 'Link', fontSize: 14, fontWeight: 600, fillVar: 'primary' });
    return { imgLabel: `${img}/${imgLabel}`, tag: `${body}/${tagT}`, title: `${body}/${title}`, link: `${body}/${link}` };
  });

  const tab = component('Tab', 720, 180, { layout: 'row', sizeX: 'hug', sizeY: 'hug', padL: 18, padR: 18, padT: 10, padB: 10, radius: 999, w: 120, h: 40 }, (c) => ({ label: text(c, 'Tab', { name: 'Label', fontSize: 14, fontWeight: 600, fillVar: 'text-muted' }) }));
  const tabOn = component('Tab / Selected', 720, 240, { layout: 'row', sizeX: 'hug', sizeY: 'hug', padL: 18, padR: 18, padT: 10, padB: 10, radius: 999, fillVar: 'primary', w: 120, h: 40 }, (c) => ({ label: text(c, 'Tab', { name: 'Label', fontSize: 14, fontWeight: 600, fillVar: 'on-primary' }) }));

  const provider = component('Provider card', 720, 320, { layout: 'row', sizeX: 'fixed', sizeY: 'hug', w: 760, h: 140, gap: 20, padL: 24, padR: 24, padT: 22, padB: 22, align: 'center', fillVar: 'card', strokeVar: ['border', 1], radiusVar: 'radius' }, (c) => {
    const avatar = frame(c, { name: 'Avatar', w: 72, h: 72, radius: 36, fill: { color: '#c9dbe8' }, layout: 'row', justify: 'center', align: 'center' });
    const ini = text(avatar, 'AB', { name: 'Initials', fontSize: 20, fontWeight: 700, fillVar: 'primary' });
    const info = col(c, { name: 'Info', sizeX: 'fill', gap: 4, w: 400 });
    const name = text(info, 'Provider name, MD', { name: 'Name', fontSize: 18, fontWeight: 700 });
    const spec = text(info, 'Specialty', { name: 'Specialty', fontSize: 14, fillVar: 'accent', fontWeight: 600 });
    const loc = text(info, 'Location · distance', { name: 'Location', fontSize: 13, fillVar: 'text-muted' });
    const next = text(info, 'Next available: date', { name: 'Availability', fontSize: 13, fillVar: 'text-muted' });
    const action = inst(c, bPrimary, { name: 'Book' }, { [bPrimary.parts.label]: { text: 'Book appointment' } });
    return { ini: `${avatar}/${ini}`, name: `${info}/${name}`, spec: `${info}/${spec}`, loc: `${info}/${loc}`, next: `${info}/${next}`, action };
  });

  // Header, shared by both desktop pages.
  const header = component('Site header', 0, 560, { layout: 'column', sizeX: 'fixed', sizeY: 'hug', w: 1440, h: 140, fillVar: 'card' }, (c) => {
    const util = row(c, { name: 'Utility bar', sizeX: 'fill', justify: 'between', padL: 80, padR: 80, padT: 9, padB: 9, fillVar: 'primary-dark', w: 1440 });
    const left = row(util, { name: 'Utility links', gap: 24 });
    for (const t of ['For medical providers', 'Research', 'Careers', 'Giving', 'Pay bill']) text(left, t, { fontSize: 13, fillVar: 'on-primary' });
    const right = row(util, { name: 'Account', gap: 24 });
    text(right, 'Make an appointment', { fontSize: 13, fillVar: 'on-primary', fontWeight: 600 });
    text(right, 'MyChart login', { fontSize: 13, fillVar: 'on-primary', fontWeight: 600 });
    const main = row(c, { name: 'Main bar', sizeX: 'fill', justify: 'between', padL: 80, padR: 80, padT: 18, padB: 18, w: 1440 });
    const logo = row(main, { name: 'Logo', gap: 10 });
    const mark = frame(logo, { name: 'Mark', w: 36, h: 36, radius: 8, fillVar: 'primary', layout: 'row', justify: 'center', align: 'center' });
    text(mark, 'M', { fontSize: 20, fontWeight: 700, fillVar: 'on-primary', fontFamily: SERIF });
    const logoText = text(logo, 'Main Line Health', { name: 'Wordmark', fontSize: 22, fontWeight: 700, fontFamily: SERIF, fillVar: 'primary' });
    const nav = row(main, { name: 'Navigation', gap: 32 });
    for (const t of ['Find a provider', 'Find a location', 'Specialties', 'Patients and visitors']) inst(nav, navItem, { name: t }, { [navItem.parts.label]: { text: t } });
    const actions = row(main, { name: 'Actions', gap: 12 });
    const search = row(actions, { name: 'Search', w: 220, sizeX: 'fixed', gap: 8, padL: 14, padR: 14, padT: 11, padB: 11, radius: 999, fillVar: 'surface', strokeVar: ['border', 1] });
    text(search, '⌕', { fontSize: 16, fillVar: 'text-muted' });
    text(search, 'Search', { fontSize: 14, fillVar: 'text-muted' });
    const care = inst(actions, bUrgent, { name: 'Get care now' }, { [bUrgent.parts.label]: { text: 'Get care now' } });
    return { logo: `${main}/${logo}`, care };
  });

  // ---------------------------------------------------------------- home (desktop)
  const home = col(pDesign, { name: 'Home · Desktop', x: 0, y: 0, w: 1440, h: 3000, sizeX: 'fixed', fillVar: 'card', clip: true });
  inst(home, header, { sizeX: 'fill' });

  // Urgent care first: what someone needs right now gets its own line under the header.
  const urgent = row(home, { name: 'Care now strip', sizeX: 'fill', gap: 28, padL: 80, padR: 80, padT: 14, padB: 14, fillVar: 'urgent-soft', w: 1440 });
  text(urgent, 'Need care now?', { fontWeight: 700, fillVar: 'urgent', fontSize: 15 });
  text(urgent, 'Emergency: call 911', { fontSize: 14 });
  text(urgent, 'Urgent care: see wait times →', { fontSize: 14, fontWeight: 600, fillVar: 'primary' });
  text(urgent, 'Virtual visit →', { fontSize: 14, fontWeight: 600, fillVar: 'primary' });
  text(urgent, 'Crisis line: call or text 988', { fontSize: 14 });

  const hero = row(home, { name: 'Hero', sizeX: 'fill', gap: 64, padL: 80, padR: 80, padT: 72, padB: 64, w: 1440 });
  const heroText = col(hero, { name: 'Hero text', sizeX: 'fill', gap: 22, w: 600 });
  text(heroText, 'HUMAN CARE', { fontSize: 13, fontWeight: 700, letterSpacing: 2, fillVar: 'accent' });
  para(heroText, 'More than health care. Human care.', { name: 'Headline', fontSize: 56, fontWeight: 700, fontFamily: SERIF, lineHeight: 1.1, fillVar: 'primary' });
  para(heroText, 'Care delivered human to human, close to home: six destinations and more than 40 satellite offices across the region.', { name: 'Intro', fontSize: 19, fillVar: 'text-muted' });
  const heroBtns = row(heroText, { name: 'Actions', gap: 14 });
  const heroFind = inst(heroBtns, bPrimary, { name: 'Find a provider' }, { [bPrimary.parts.label]: { text: 'Find a provider' } });
  inst(heroBtns, bSecondary, { name: 'Find a location' }, { [bSecondary.parts.label]: { text: 'Find a location' } });
  const photo = frame(hero, { name: 'Hero photo', w: 600, h: 440, radius: 24, fill: { color: '#cfe0ec' }, layout: 'column', justify: 'center', align: 'center', gap: 6, clip: true });
  text(photo, 'Hero photo', { fontSize: 16, fontWeight: 600, fillVar: 'primary' });
  text(photo, 'Parent and baby · replace with brand photography', { fontSize: 13, fillVar: 'text-muted' });

  const quickRow = row(home, { name: 'Quick actions', sizeX: 'fill', gap: 16, padL: 80, padR: 80, padB: 72, align: 'start', w: 1440 });
  const qa = [['⚕', 'Find a provider', 'Search by name, specialty or condition'], ['▤', 'Patient portal', 'Log in to MyChart'], ['✚', 'Urgent care', 'Locations and wait times'], ['ⓘ', 'Patient resources', 'Prepare for your visit'], ['$', 'Pay bill', 'Billing and insurance'], ['♥', 'Donate', 'Support care in your community']];
  const quickIds = qa.map(([g, l, d]) => inst(quickRow, quick, { name: l, sizeX: 'fill', sizeY: 'fixed', h: 168 }, { [quick.parts.glyph]: { text: g }, [quick.parts.label]: { text: l }, [quick.parts.desc]: { text: d } }));

  const sched = col(home, { name: 'Scheduling', sizeX: 'fill', gap: 28, padL: 80, padR: 80, padT: 72, padB: 72, fillVar: 'surface', w: 1440 });
  para(sched, 'Online scheduling made easy', { fontSize: 36, fontWeight: 700, fontFamily: SERIF, fillVar: 'primary' });
  const tabs = row(sched, { name: 'Tabs', gap: 8 });
  inst(tabs, tabOn, { name: 'Primary Care' }, { [tabOn.parts.label]: { text: 'Primary Care' } });
  for (const t of ['Cardiology', 'Labs and Pathology', 'Mammography']) inst(tabs, tab, { name: t }, { [tab.parts.label]: { text: t } });
  const cards = row(sched, { name: 'Patient types', sizeX: 'fill', gap: 24, align: 'start', w: 1280 });
  const patientCard = (title, body, button, comp) => {
    const card = col(cards, { name: title, sizeX: 'fill', sizeY: 'fixed', h: 200, gap: 14, padL: 32, padR: 32, padT: 28, padB: 28, fillVar: 'card', radiusVar: 'radius', strokeVar: ['border', 1], w: 600 });
    text(card, title, { fontSize: 22, fontWeight: 700 });
    para(card, body, { fillVar: 'text-muted', fontSize: 15 });
    inst(card, comp, { name: button }, { [comp.parts.label]: { text: button } });
  };
  patientCard('Existing patients', 'Book, change or cancel primary care visits in MyChart, any time of day.', 'Log in to MyChart', bPrimary);
  patientCard('New patients', 'Pick a time that suits you with a primary care provider near you. No account needed to start.', 'Schedule now', bAccent);
  const notice = row(sched, { name: 'Safety notice', gap: 10, padL: 16, padR: 16, padT: 12, padB: 12, fillVar: 'urgent-soft', radiusVar: 'radius-sm' });
  text(notice, '!', { fontWeight: 700, fillVar: 'urgent' });
  text(notice, 'For emergencies, call 911. If you are having thoughts of suicide, call 988.', { fontSize: 14 });

  const stories = col(home, { name: 'Stories', sizeX: 'fill', gap: 28, padL: 80, padR: 80, padT: 72, padB: 80, w: 1440 });
  const sHead = row(stories, { name: 'Heading', sizeX: 'fill', justify: 'between', w: 1280 });
  text(sHead, 'Hear our stories', { fontSize: 36, fontWeight: 700, fontFamily: SERIF, fillVar: 'primary' });
  text(sHead, 'View all stories →', { fontSize: 15, fontWeight: 600, fillVar: 'primary' });
  const sRow = row(stories, { name: 'Cards', sizeX: 'fill', gap: 24, align: 'start', w: 1280 });
  const st = [['PHYSICAL THERAPY AND REHAB', 'Back on her feet after a stay at Bryn Mawr Rehab Hospital'], ['ADDICTION RECOVERY', 'Finding a way forward at Mirmont Treatment Center'], ['HEART AND VASCULAR', 'A second chance, and the care team that made it possible']];
  for (const [t, ti] of st) inst(sRow, story, { name: ti.slice(0, 24), sizeX: 'fill' }, { [story.parts.tag]: { text: t }, [story.parts.title]: { text: ti } });

  const news = row(home, { name: 'Newsletter', sizeX: 'fill', justify: 'between', gap: 40, padL: 80, padR: 80, padT: 48, padB: 48, fillVar: 'accent', w: 1440 });
  const nText = col(news, { name: 'Text', gap: 8, sizeX: 'fill', w: 600 });
  para(nText, 'Content you want, delivered to your inbox', { fontSize: 28, fontWeight: 700, fontFamily: SERIF, fillVar: 'on-primary' });
  para(nText, 'Health tips, stories and events from the Well Ahead Newsletter.', { fontSize: 15, fillVar: 'on-primary' });
  const form = row(news, { name: 'Form', gap: 10 });
  const field = row(form, { name: 'Email field', w: 340, sizeX: 'fixed', padL: 16, padR: 16, padT: 13, padB: 13, radiusVar: 'radius-sm', fillVar: 'card' });
  text(field, 'Email address', { fontSize: 15, fillVar: 'text-muted' });
  inst(form, bPrimary, { name: 'Submit' }, { [bPrimary.parts.label]: { text: 'Subscribe' } });

  const footer = col(home, { name: 'Footer', sizeX: 'fill', gap: 40, padL: 80, padR: 80, padT: 64, padB: 40, fillVar: 'primary-dark', w: 1440 });
  const fCols = row(footer, { name: 'Columns', sizeX: 'fill', gap: 48, align: 'start', w: 1280 });
  const fFirst = col(fCols, { name: 'Contact', gap: 12, sizeX: 'fill', w: 300 });
  text(fFirst, 'Main Line Health', { fontSize: 22, fontWeight: 700, fontFamily: SERIF, fillVar: 'on-primary' });
  text(fFirst, '1.866.CALL.MLH (1.866.225.5654)', { fontSize: 15, fillVar: 'on-primary', fontWeight: 600 });
  text(fFirst, 'Facebook · LinkedIn · Instagram · YouTube', { fontSize: 13, fillVar: 'on-primary', opacity: 0.8 });
  const fc = (title, links) => {
    const c = col(fCols, { name: title, gap: 10, sizeX: 'fill', w: 200 });
    text(c, title, { fontSize: 14, fontWeight: 700, fillVar: 'on-primary' });
    for (const l of links) text(c, l, { fontSize: 14, fillVar: 'on-primary', opacity: 0.8 });
  };
  fc('Find a provider', ['Primary care', "Women's health", 'Heart and vascular', 'Cancer', 'Orthopaedics']);
  fc('Find a location', ['Hospitals', 'Health centers', 'Urgent care', 'Practices', 'Imaging', 'Labs and pathology']);
  fc('Other resources', ['About', 'Language assistance services', 'Well Ahead Blog', 'News', 'Events', 'Careers', 'Contact us']);
  frame(footer, { name: 'Divider', w: 1280, h: 1, sizeX: 'fill', fill: { color: '#ffffff', opacity: 0.2 } });
  const legal = row(footer, { name: 'Legal', sizeX: 'fill', justify: 'between', w: 1280 });
  text(legal, 'HIPAA Privacy Notice · Price Transparency · Terms of Use · Web Privacy Statement · Non-discrimination Notice', { fontSize: 12, fillVar: 'on-primary', opacity: 0.75 });
  text(legal, '© 2026 Main Line Health · Give feedback', { fontSize: 12, fillVar: 'on-primary', opacity: 0.75 });

  // ---------------------------------------------------------------- home (mobile)
  const mob = col(pDesign, { name: 'Home · Mobile', x: 1560, y: 0, w: 390, h: 1600, sizeX: 'fixed', fillVar: 'card', clip: true });
  const mHead = row(mob, { name: 'Header', sizeX: 'fill', justify: 'between', padL: 20, padR: 20, padT: 16, padB: 16, w: 390 });
  const mLogo = row(mHead, { name: 'Logo', gap: 8 });
  const mMark = frame(mLogo, { name: 'Mark', w: 30, h: 30, radius: 7, fillVar: 'primary', layout: 'row', justify: 'center', align: 'center' });
  text(mMark, 'M', { fontSize: 17, fontWeight: 700, fillVar: 'on-primary', fontFamily: SERIF });
  text(mLogo, 'Main Line Health', { fontSize: 18, fontWeight: 700, fontFamily: SERIF, fillVar: 'primary' });
  text(mHead, '☰', { fontSize: 24, fillVar: 'primary' });
  const mUrgent = row(mob, { name: 'Care now', sizeX: 'fill', justify: 'between', padL: 20, padR: 20, padT: 12, padB: 12, fillVar: 'urgent-soft', w: 390 });
  text(mUrgent, 'Need care now?', { fontWeight: 700, fillVar: 'urgent', fontSize: 14 });
  text(mUrgent, 'Urgent care →', { fontWeight: 600, fillVar: 'primary', fontSize: 14 });
  const mHero = col(mob, { name: 'Hero', sizeX: 'fill', gap: 16, padL: 20, padR: 20, padT: 28, padB: 28, w: 390 });
  const mPhoto = frame(mHero, { name: 'Hero photo', w: 350, h: 200, sizeX: 'fill', radius: 16, fill: { color: '#cfe0ec' }, layout: 'row', justify: 'center', align: 'center' });
  text(mPhoto, 'Hero photo', { fontSize: 14, fontWeight: 600, fillVar: 'primary' });
  para(mHero, 'More than health care. Human care.', { fontSize: 34, fontWeight: 700, fontFamily: SERIF, lineHeight: 1.12, fillVar: 'primary' });
  para(mHero, 'Six destinations and 40+ offices close to home.', { fontSize: 16, fillVar: 'text-muted' });
  const mFind = inst(mHero, bPrimary, { name: 'Find a provider', sizeX: 'fill' }, { [bPrimary.parts.label]: { text: 'Find a provider' } });
  const mQuick = col(mob, { name: 'Quick actions', sizeX: 'fill', gap: 12, padL: 20, padR: 20, padB: 28, w: 390 });
  for (let r = 0; r < 3; r++) {
    const qr = row(mQuick, { name: `Row ${r + 1}`, sizeX: 'fill', gap: 12, align: 'start', w: 350 });
    for (const [g, l, d] of qa.slice(r * 2, r * 2 + 2)) inst(qr, quick, { name: l, sizeX: 'fill', sizeY: 'fixed', h: 184 }, { [quick.parts.glyph]: { text: g }, [quick.parts.label]: { text: l }, [quick.parts.desc]: { text: d } });
  }

  // ---------------------------------------------------------------- find a provider
  const fp = col(pDesign, { name: 'Find a provider · Desktop', x: 2070, y: 0, w: 1440, h: 1400, sizeX: 'fixed', fillVar: 'surface', clip: true });
  const fpHeader = inst(fp, header, { sizeX: 'fill' });
  const fpTop = col(fp, { name: 'Search', sizeX: 'fill', gap: 20, padL: 80, padR: 80, padT: 48, padB: 40, fillVar: 'card', w: 1440 });
  para(fpTop, 'Find a provider', { fontSize: 44, fontWeight: 700, fontFamily: SERIF, fillVar: 'primary' });
  const fpForm = row(fpTop, { name: 'Search form', sizeX: 'fill', gap: 12, w: 1280 });
  const inputBox = (label, w, fill) => { const f = row(fpForm, { name: label, w, sizeX: fill ? 'fill' : 'fixed', gap: 8, padL: 16, padR: 16, padT: 14, padB: 14, radiusVar: 'radius-sm', fillVar: 'card', strokeVar: ['border', 1.5] }); text(f, label, { fontSize: 15, fillVar: 'text-muted' }); };
  inputBox('Name, specialty or condition', 600, true);
  inputBox('ZIP code or city', 280, false);
  inst(fpForm, bPrimary, { name: 'Search' }, { [bPrimary.parts.label]: { text: 'Search' } });
  const chips = row(fpTop, { name: 'Filters', gap: 8 });
  inst(chips, tabOn, { name: 'Accepting new patients' }, { [tabOn.parts.label]: { text: 'Accepting new patients' } });
  for (const t of ['Online scheduling', 'Video visits', 'Within 10 miles', 'Language']) inst(chips, tab, { name: t }, { [tab.parts.label]: { text: t } });
  const results = col(fp, { name: 'Results', sizeX: 'fill', gap: 16, padL: 80, padR: 80, padT: 32, padB: 64, w: 1440 });
  text(results, '126 providers near Bryn Mawr, PA', { fontSize: 15, fontWeight: 600, fillVar: 'text-muted' });
  const pr = [['JR', 'Jordan Rivera, MD', 'Primary Care', 'Bryn Mawr · 1.2 mi', 'Next available: Tomorrow'], ['AP', 'Asha Patel, DO', 'Cardiology', 'Lankenau Medical Center · 4.8 mi', 'Next available: Thu, Jan 7'], ['MK', 'Morgan Kim, MD', "Women's Health", 'Paoli · 7.1 mi', 'Next available: Mon, Jan 11']];
  for (const [i, nm, sp, lo, nx] of pr) inst(results, provider, { name: nm, sizeX: 'fill' }, { [provider.parts.ini]: { text: i }, [provider.parts.name]: { text: nm }, [provider.parts.spec]: { text: sp }, [provider.parts.loc]: { text: lo }, [provider.parts.next]: { text: nx } });
  text(pDesign, 'Provider names are made up for the mockup.', { x: 2070, y: -56, fontSize: 13, fillVar: 'text-muted' });

  // ---------------------------------------------------------------- prototype links
  const go = (to, transition = 'slide-left') => ({ to, transition, duration: 300 });
  ops.push({ op: 'set', id: pDesign, props: { startFrame: home } });
  for (const o of [heroFind, quickIds[0]]) ops.push({ op: 'set', id: o, props: { onClick: go(fp) } });
  // The provider page's header logo goes back home: an override on the header instance.
  ops.push({ op: 'set', id: fpHeader, props: { overrides: { [header.parts.logo]: { onClick: go(home, 'slide-right') } } } });

  if (!a.store.change(ops)) throw new Error('The design could not be added.');
  a.setPage(pDesign);
  a.fit();
  return { ops: ops.length, home, mob, fp, comps: Object.keys(comps).length };
}
