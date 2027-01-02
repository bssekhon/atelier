# Atelier

An in-house design tool: a shared canvas where several people draw and edit the same file at once,
with components and instances, variables with modes, auto layout, click-through prototypes, and code export.

It is a separate product from Keystone CMS and shares nothing with it except the stack (ASP.NET Core 10 + React/TypeScript,
files on disk or SQL Server).

## Run it

Needs the .NET 10 SDK and Node 20+.

```powershell
cd atelier\web         # wherever you keep it, e.g. C:\Users\you\source\atelier
npm install
npm run build                     # builds the editor into src\Atelier.Server\wwwroot

cd ..\src\Atelier.Server
$env:ATELIER_ADMIN_PASSWORD = "choose-a-long-password"   # only used the first time, to create "admin"
dotnet run                        # http://localhost:5090
```

Sign in as `admin` with that password, then add people under **People** (Admin, Editor or Viewer).

For editor development, run the server as above and `npm run dev` in `web\` (http://localhost:5173, which forwards API and
WebSocket calls to :5090).

### Storage

`appsettings.json` → `Atelier:Store`:

| Provider | Setting | Notes |
|---|---|---|
| `File` (default) | `Folder` (default `../../data`, i.e. `atelier\data`) | users.json, files.json, tokens.json, `docs/`, `ops/`, `assets/`, `libraries/` |
| `SqlServer` | `ConnectionStrings:Atelier` | Tables are created on first start |

Images are limited by `Atelier:MaxImageMegabytes` (15). Set `Atelier:DataProtection:KeysFolder` if you run behind a load
balancer or want sign-ins to survive a reinstall.

**One server instance per file.** Live editing keeps each open file in memory on the server that has it open. Run one
instance, or route each file to one instance (sticky sessions by file ID).

## Using it

| | |
|---|---|
| Tools | `V` move · `F` frame · `R` rectangle · `O` ellipse · `T` text · `H` or hold `Space` to pan · image button, drop or paste images |
| View | wheel pans · `Ctrl`+wheel / pinch zooms · `Shift+1` fit · `Shift+2` selection · `Shift+0` 100% |
| Select | click picks a frame's direct layers; double-click goes a level in (also into instances); `Ctrl`+click picks the deepest; `Esc` goes out; `Enter` goes in |
| Edit | drag moves (snaps to edges and centres), `Shift` locks an axis, `Alt`+drag duplicates, handles resize (`Shift` keeps proportions), arrows nudge (`Shift` ×10) |
| Structure | `Ctrl+G` / `Ctrl+Alt+G` frame selection · `Shift+A` auto layout · `Ctrl+Alt+K` component · `Ctrl+]` / `Ctrl+[` order · `Ctrl+D` duplicate · `Ctrl+Shift+H` hide · `Ctrl+Shift+L` lock |
| Undo | `Ctrl+Z`, `Ctrl+Shift+Z` (your own changes only; others' stay) |

- **Auto layout** (row/column, gap, padding, distribute, align; each layer fixed, hug or fill). Drag a layer inside an auto
  layout frame to reorder it; drag it out to place it freely.
- **Components**: select a frame and press `Ctrl+Alt+K`. Add instances from **Assets** (click, or drag onto the canvas).
  Change text, colours or visibility inside an instance (double-click in) and it's kept as an override; **Reset overrides**,
  **Detach** and **Go to main component** are in the Design tab. Instances can contain instances.
- **Variables** (top bar): collections of colours, numbers and texts with a column per mode (Light/Dark, Compact/Comfy…).
  Bind with the ◇ button next to fill, stroke, radius, gap or font size. Pick a frame's mode under **Variable modes**;
  everything inside follows it.
- **Prototype** tab: pick a layer and choose what a click does: **Go to a frame**, **Open an overlay** (a frame shown over
  this one: centre, top, bottom, left or right; optionally dimming what's behind and closing on a click outside), **Go back**,
  **Close the overlay** or **Open a web address**. Animations: instant, dissolve, **smart animate** (layers with the same name
  in both frames move, resize, fade and change colour; the rest fade in or out) and slides. **▶ Present** opens the flow in a
  new tab (click links, `←` back, which plays the way in backwards, `R` restart, `Esc` closes an overlay or goes back to
  editing). The presentation updates live as people edit.
- **Code** tab: React + CSS, HTML + CSS, SVG for the selected layer, and design tokens (JSON and CSS custom properties) for the
  file. Auto layout becomes flexbox; variables become `var(--collection-name)`; each component becomes a React component whose
  texts are props, and instances pass their overridden texts. **Export** in the Design tab saves PNG (1–4×) or SVG.

## Projects

Projects group files, for example one per client, product or website. The file list's sidebar has **All files**, each project
(with its number of files) and **No project**; ＋ makes a project. Inside a project, **+ New design file** and **Import from
Figma** put the new file there, and a file's ⋯ menu has **Move to project…**. The editor's header shows the file's project
and links back to it.

* **Who sees it:** *Everyone in Atelier* (the default), or *Only its members (and Admins)*. A private project, its files, their
  reviews, images, published libraries (over MCP too) and live editing are hidden from everyone else: to them the file doesn't
  exist (404). Only people who can see a file are notified about it, and webhooks (Slack, Teams, JSON) aren't told about
  files in private projects. Members can be any role; roles and site access still decide what they can do.
* **Who manages it:** Designers, Approvers and Admins make projects. Admins and whoever made a project rename it, change who
  sees it and delete it; whoever changes a private project stays a member. Deleting a project keeps its files, in no project
  (so everyone sees them).
* **Files in no project** are seen by everyone, as before projects existed.

## Brand fonts

Admins add fonts under **Fonts** (file list header): upload a WOFF2, WOFF, TTF or OTF file per family, weight and style (the
form guesses them from the file name; the same three again replace the old file). Every file can use them: text layers pick
them from the **Font** list, marked *(brand)*, with the system font as the fallback. Atelier serves the files itself, so the
Content-Security-Policy is unchanged. Text is measured again once the fonts have loaded, so sizes match what's drawn.

* **Code tab:** CSS that uses a brand font starts with `@font-face` rules pointing at `fonts/<Family>-<weight>.woff2`;
  download the files from the Fonts page into a `fonts` folder next to it.
* **Libraries:** a published library lists the brand faces its components' CSS uses (`fonts`: id, family, weight, style,
  format, mimeType), worked out by the server. MCP's `get_library` and `get_tokens` include that list, and `get_font` returns
  a face's file (only one its library uses).
* Only upload fonts your licence allows on the web.

## Mixed text styles

Part of a text can have its own weight, slant, underline, strike-through, colour or link. While editing a text (double-click
it), select some of it and use the bar above it, or `Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+U` underline, `Ctrl+Shift+X`
strike-through, `Ctrl+K` link; with nothing selected the bar styles the whole text. ⌫ on the bar clears the styles of the
selection. Typing inside a styled word continues its style.

* **In code and exports:** each styled part is a `<span>` (or an `<a>` for a link) with its own class; SVG gets `<tspan>`s.
* **In the published library:** a text with mixed styles becomes a **rich text** content field, so authors keep bold,
  italics, underline, strike-through and links (colours stay in the design only: the CMS's rich text has none). Set the
  layer's content field to **Fixed** to keep the design's text exactly, colours included; its links become link fields.
* Sizes and fonts stay the layer's own (one size and font per text).

## Motion

**Motion** in the Design panel makes a layer move on the published page:

* **Appear:** when the page loads, when it's scrolled into view, or each time it comes into view. Pick an effect (fade,
  slide up/down/in, grow, blur in) or set where it starts from yourself (opacity, x, y, scale, turn, blur), then the
  duration, delay and easing (ease out, in and out, in, linear, spring).
* **On scroll:** linked to scrolling, from how it looks as it comes in at the bottom of the window to how it looks as it
  leaves at the top: parallax (slower or faster), zoom in, fade through, turn, or your own (move, scale, fade, turn).
* **Stagger** (on a frame): the layers in it with an appear effect start one after another, this far apart. On a frame
  that's a CMS list, the list's items come in one by one.
* **On hover** and **On press:** scale, move and fade while the pointer is over it or pressing it; **Spring** settles them
  with a little bounce.
* **▶** in the section previews it on the canvas; **Present** plays it (appear effects start when the frame is shown or
  scrolled to, hover and press follow the pointer).
* **In code and the library:** each layer gets a `data-motion` attribute (names and numbers only, such as
  `appear=view o=0 y=24 t=500`), played by a small runtime with [Motion](https://motion.dev) (MIT). HTML export adds
  `motion.js` (Motion from a CDN); React export adds `motion-runtime.js` (`npm install motion`). Visitors who ask their system
  for less motion don't see it.

## Masks

Tick **Use as mask** in **Layer** (or `Ctrl+Alt+M`) on a rectangle, ellipse, vector or frame. It isn't drawn; its outline
clips the layers above it in the same frame, up to the next mask. Put the mask and what it masks in a frame of their own to
keep it from clipping the rest (a circle over a photo: a frame with the circle, then the photo). Masks come across in code as
`clip-path: path(…)` and in SVG as a `<clipPath>`.

## Gradients, effects and blend modes

* **Gradients:** in **Fill**, change **Solid** to **Linear gradient** or **Radial gradient**. Set the angle (180° runs top to
  bottom) and each stop's position, colour and opacity; **＋ Add stop** adds one. Text can have a gradient too.
* **Effects:** **Effects ＋** adds a drop shadow; change its type to **Inner shadow**, **Layer blur** or **Background blur**.
  A layer can have several, each with ● to hide it and － to remove it. Shadows have x, y, blur, spread, colour and opacity.
  Background blur blurs what's behind the layer, so give the layer a see-through fill (lower the fill's %).
* **Blend:** in **Layer**, pick a blend mode (multiply, screen, overlay and the other CSS blend modes).
* **In code and exports:** CSS gets `linear-gradient()`/`radial-gradient()`, `box-shadow` (with `inset` and spread),
  `filter: blur()`, `backdrop-filter` and `mix-blend-mode`; SVG gets gradients, blur and drop-shadow filters. Older files keep
  their one shadow until you edit the layer's effects.

## Responsive layouts

* **Constraints:** a layer in a frame without auto layout has a horizontal constraint (Left, Right, Centre, Left & right,
  Scale) and a vertical one (Top, Bottom, Centre, Top & bottom, Scale) in the Design panel's **Responsive** section. They
  decide where it goes when the frame changes size: when you resize the frame, when an instance is made bigger or smaller
  than its component, and at a breakpoint. Exported CSS uses them (`right`, centring, `left` + `right`, percentages).
* **Breakpoints:** the top bar's 🖥 / ▯ / 📱 switch designs at Desktop (the base), Tablet (up to 1023px, shown at 768px)
  and Mobile (up to 767px, shown at 375px). Mark a top-level frame or component **Resizes to each breakpoint**: at a
  breakpoint it takes that width, and changes to layout inside it (position, size, sizing, auto layout, padding, gap,
  visibility, font size, line height, alignment, radius, constraints) apply at that width only, stored as that layer's
  `bp` overrides. Colours, texts and images stay the same at every width. **Reset to desktop** clears a layer's changes at
  the current breakpoint; setting a value back to the desktop one clears it too.
* **Out of Atelier:** the Code tab writes the desktop CSS plus `@media (max-width: …)` blocks with only what changes; the
  present view picks the breakpoint from the window's width; published library components carry `breakpoints`
  (id, name, maxWidth, css) for programs to wrap in media queries.

Canvas scroll bars show when layers are out of view: drag a bar to move around the page, or click its track to move a screenful.

## Libraries: components shared across files

A file can use another file's components and variables, such as a design-system file's buttons and brand tokens. In the
**Assets** panel, **📚 Libraries** → *Add a library* lists the files you can see whose approved version has components.
Adding one copies that file's **approved** shared components (those placed straight on its pages, with what's inside them)
and all its variable collections into this file, on a read-only **📚 Library:** page, with their pictures copied into this
file. Instances and variable bindings in this file use the copies, and Assets lists them under the library's page.

* **Read only here:** the copies can't be edited, moved or deleted in this file (the server refuses it): change them in the
  source file, get them approved, then update.
* **Updates on request:** when the source approves a newer version, a banner over the canvas offers **Update components**
  (also in Libraries). The copy is made to match as draft changes, which are reviewed and approved like any other. A
  component removed from the source stays while this file still uses it.
* **Removing** a library works when nothing in the file uses its components or variables.
* Only people with access to the shared design system add, update or remove libraries. A file can't use a library that uses
  it. Components copied from a library aren't published in this file's own library (Keystone imports them from their source).

## Comments on the canvas

Everyone who can see a file comments on it, Viewers included (on the approved version). Pick **💬** in the toolbar (or press
`C`) and click the canvas: the comment is pinned to the frame under the click, so it moves with the frame (where that frame
doesn't exist, as in an approved version that predates it, the pin stays where it was dropped). Threads have replies,
**@mentions** (type `@` and pick someone who can see the file), **Resolve** / **Reopen** (a reply reopens a resolved thread)
and delete (your own messages; the first message deletes the thread when nobody else has replied; Admins can delete any).
The **💬** tab on the right lists the threads (open first; *Show resolved* for the rest) and jumps to each.

People mentioned get *mentioned you*, everyone else in the thread gets *replied*, by the bell and email (only people who can
see the file; webhooks stay quiet for private projects). Links open the file at the comment. Comments are stored apart from
the document: they're never design changes, never need approving, and appear the same in the draft and approved views.
Changes reach everyone with the file open at once; read-only views check every 15 seconds.

## Roles, drafts and approval

| Role | Can |
|---|---|
| **Admin** | Everything: people, sites, approving anything (their own changes too), publishing, deleting files |
| **Approver** | Design, and approve or ask for changes on other people's reviews (never their own), publish |
| **Designer** | Design in the draft and ask for reviews; can't approve or publish |
| **Viewer** | See the approved version of each file and present it; read and comment on reviews shared with them |

Older stores' **Editor** accounts become **Designer** at start-up.

- **The draft** is the live, multiplayer document everyone who designs works in. **The approved version** is a frozen copy:
  it's what viewers open, what `▶ Present` shows them, what the file list shows them, and what the published library (and so
  Keystone) is built from. Edits never reach it directly.
- The editor's top bar shows **Draft · N changes** (against the approved version) and **Approved** (opens the approved version
  read-only). **Ask for review** sends the changed parts you have access to, with a title, a note and the people to ask. The
  review keeps a copy of the draft as it was: later edits aren't included until you choose **Update with my latest draft**.
- **Reviews** (file list, editor) lists what's waiting for you, yours, and the rest; each review has a link to share. A review
  shows every changed page, frame and component as *approved* and *proposed* pictures side by side, token changes as a table,
  and the conversation. Approvers **Approve** (optionally publishing the library at once) or **Request changes** with a note.
- Approving copies only the review's parts into a new approved version: approving the Acme site doesn't approve someone's
  unfinished shared or Beta changes. If a site's pages use shared components that aren't approved yet, approving is refused
  until the shared design system is included (or approved first).

## Version history and rollback

Every approved version is kept. **History** (in the editor's top bar, or a file's ⋯ menu) lists them with who approved each,
from which review, and why; pick one to see what it changed (pictures side by side, token tables), **Open read-only** or
**▶ Present** it (`/files/{id}?n=3`, `/present/{id}?n=3`).

Approvers and admins can **Restore…** an older version: the whole file, or only some parts (the shared design system, a
site), as a new approved version. Nothing is lost: the version it replaces stays in the history. Tick **Also put the draft
back** to reset those parts of the draft too: everyone with the file open sees it change at once (draft work in those parts
that isn't in the restored version is removed, so use it for real rollbacks). Publish the library afterwards so Keystone
follows. Versions approved before history was kept only keep the latest one.

## Notifications

The 🔔 shows what concerns you: a review you're asked to look at (or could approve), comments, changes asked for, updates,
approvals and withdrawals of reviews you take part in, and restored versions of parts you work on. You're never told about
your own actions.

- **Email**: each person sets their address and whether they want emails (🔔 → Settings; admins can set addresses on People).
  Configure the SMTP server under `Atelier:Email` (Host, Port, UseSsl, User, Password, From, FromName) and set
  `Atelier:PublicUrl` (e.g. `https://atelier.example.com`) so links point to the right place. Keep the password in an
  environment variable (`Atelier__Email__Password`) or a secret store, not in appsettings.json.
- **Slack / Microsoft Teams / your own programs**: admins add webhooks under **Notifications** (file list). Slack: an
  incoming-webhook URL. Teams: in the channel, Workflows → "Post to a channel when a webhook request is received", and paste
  its URL (Atelier posts an Adaptive Card). JSON: the event as JSON. Choose which events each one gets, and **Send a test**.
- Emails and posts are sent in the background with three tries; the admin page shows each webhook's last result.

## Multi-site

Like Keystone's site definitions: one **shared design system** and any number of **sites**.

- Admins add sites (key and name) under **Sites**. Give each Keystone site's name as the key to match them up.
- In a file, the Pages panel's ⊕ adds a site: it gets its own pages (grouped under its name) and a site node that holds its
  token values. Pages without a site, the components on them and the variable collections are the shared design system.
- **Variables → Values for: Acme** edits Acme's own values (bold) and the mode it uses by default; the rest come from Shared,
  and ↺ goes back. Acme's pages are drawn with Acme's values, so a shared component shows Acme's colours there.
- **Site access** (People): designers and approvers can be limited to the shared design system and/or particular sites. The
  server refuses their edits anywhere else (the editor marks those parts 🔒), and they can only send and approve those parts.

## Libraries, MCP and Keystone

Other programs read a file through its **published library**, never the draft, so they see approved, versioned designs only.

- Approvers publish from the approved version: **Approve** on a review (with "Publish the library") or **Assets → Publish approved
  version**. A library has every component (HTML with content slots, CSS, a preview picture), the shared design tokens, and for
  each site its own components and its tokens with its values applied.
- Inside a component, each text layer becomes a content field (text, or multi-line for long texts), each image an image field, and
  links come from layers named "…link…", instances of components named "Button…" and button components themselves. Change this per
  layer under **Content field** in the Design tab (field name, type, fixed, link or not). Layers still called "Text 3" are named after
  their text.
- **Access tokens** (file list) creates read-only tokens (`atk_…`, shown once, stored as SHA-256 hashes) that act as you.
- `POST /mcp` is a read-only MCP server (Streamable HTTP, JSON answers). Tools: `list_files`, `get_library`, `get_component`,
  `get_tokens`, `get_asset` (only images a published library uses). `get_library` and `get_tokens` take an optional `site` for
  one site's view (shared components plus its own; tokens with its values). It accepts tokens only (never the sign-in cookie), refuses
  cross-site browsers (Origin check) and allows 600 calls a minute per token.

Keystone CMS imports these (Admin → Design): components become a template and a rendering, tokens a site theme; importing again
updates them in place. For a multi-site design, pick the **Design site** there: its components (named "… - Acme Health") and its
token values go to the matching Keystone site. See Keystone's README, "Design imports". Any MCP client can use the same tools, for example:

```json
{ "mcpServers": { "atelier": { "type": "http", "url": "https://atelier.example.com/mcp", "headers": { "Authorization": "Bearer atk_…" } } } }
```

## How it works

- A file is a flat map of nodes: `{ id, type, parent, key, …properties }`. `key` is a fractional index, so moving a layer
  between two others never renumbers anything.
- Edits are small operations (create, set, move, delete) sent in batches over one WebSocket per open file
  (`/ws/files/{id}`). The server applies batches in arrival order, all or nothing, and the last write wins per property.
  It acknowledges the sender and passes the batch to everyone else. Each client shows its own unacknowledged edits on top
  of the server's state until they're acknowledged, then follows the server. A batch the server refuses is dropped and
  the sender is told why.
- Every batch is appended to an operation log; the document is snapshotted every 200 batches and when the last person
  leaves. Opening a file loads the snapshot and replays the log.
- Cursors, selections and the current page are passed on to the others but never stored.
- Layout (instances, overrides, variables, auto layout, text wrapping) is computed in the browser (`web/src/doc/layout.ts`)
  and drawn on a canvas (`render.ts`). Export uses the same layout, so the code matches the canvas.

## Security

Cookie sign-in (HttpOnly, SameSite=Strict); state-changing calls need the `X-Atelier-Request` header; the WebSocket only
accepts this site's pages (Origin check); PBKDF2 passwords; sign-in rate limit; strict Content-Security-Policy; uploaded
images are checked by their bytes (PNG, JPEG, GIF, WebP; no SVG) and served with a sandbox policy. Website imports reach
public addresses only (see Importing a website). Viewers' edits, edits
outside someone's sites, self-approval and publishing by designers are refused by the server, not just hidden in the UI.
Viewers' connections get the approved version only: the draft never reaches them (except in reviews shared with them).

## Tests

```powershell
dotnet test tests\Atelier.Tests                       # document engine, rooms, passwords, tokens, libraries, MCP, site access, reviews, history, notifications, website import, assistant
cd web; npm test                                      # fractional keys, operations, layout, library export, site tokens, design checks
```

Offline (no NuGet): `dotnet build tests\Atelier.Tests -p:AtelierOffline=true --configfile nuget.offline.config` then
`dotnet tests\Atelier.Tests\bin\Debug\net10.0\Atelier.Tests.dll` (set `ATELIER_TEST_FILTER=WebsiteTests` to run some). The website test that drives
a real browser runs only where Chrome, Edge or Chromium is installed.

## Vectors

Draw your own shapes and icons, or bring them in:

* **Pen** (P): click to add corner points, click and drag for curves, click the first point to close the shape (it gets a
  fill), or press Enter, Escape or double-click to leave it open.
* **Edit points**: double-click a vector (or press Enter, or *Edit points* in the Design panel). Drag points and handles;
  Alt+drag moves one handle on its own; double-click a point to switch between corner and curve; Delete removes it.
  Enter or Escape finishes. Rectangles and ellipses can become vectors with *Convert to vector*.
* **Combine** two or more shapes in the same frame: Union, Subtract (the ones above cut out of the bottom one), Intersect and
  Exclude. The result takes the bottom shape's place and look. Curves become short straight lines (accurate to 0.2px).
* **SVG**: paste SVG markup or drop an .svg file onto the canvas to get editable vectors (in a frame when there's more than one
  shape), with their fills, strokes and line ends. Scripts, event handlers, links and anything that isn't a shape are dropped.
* Vector settings: line ends and joins, and whether overlapping parts are filled or make holes. Fill and stroke can use
  variables like any layer. The stroke stays the same width when a vector is resized.

In code, exports and published libraries a vector is inline SVG (`<svg viewBox …><path d …></path></svg>`) with its colours
in CSS, so the website can restyle it. Keystone accepts exactly that shape.

## Design assistant

**✦ Assistant** (top bar, for people who can edit) opens a chat over the canvas. Describe a change ("add a testimonials section
below the hero using our cards", "tighten the spacing in this", "make this work on mobile") and the assistant proposes it:

* It sees the page you're on (layers, sizes, colours, auto layout, text), what you've selected, the file's components and
  variables, and a picture of what you're looking at. It's told to use your components (as instances) and variables, match
  the file's spacing and type, and ask when a request is unclear.
* Its answer says what it did and how many layers it adds, changes or deletes. Nothing changes until you click **Apply**; it
  goes through the normal editing path (your sites and permissions, the breakpoint you're looking at), the new and changed
  layers are selected, and **Undo** (or Ctrl+Z) takes it back. Changes to a layer inside an instance become overrides.
* Proposals are checked against the file before you see them; if one wouldn't apply, the assistant is told why and tries
  once more.

It needs an Anthropic API key on the server: set `Atelier:Ai:ApiKey` as an environment variable (`Atelier__Ai__ApiKey`) or
user secret, never in `appsettings.json`. Also `Atelier:Ai:Model` (default `claude-opus-5-5`) and `Atelier:Ai:BaseUrl`.
Requests are limited to 20 a minute per person. What the assistant sees of the file is sent to Anthropic.

## Design checks

The editor's **Checks** tab (its count shows on the tab) looks over the desktop design of every page for what a reviewer would
otherwise catch by eye:

* **Low contrast**: text against what's behind it, by the WCAG rule (4.5:1; 3:1 for text 24px and up, or 18.7px bold). Text
  over pictures and gradients isn't judged. Text inside instances is checked with its overrides.
* **Text too small**: under 12px.
* **Colours not from variables**: fills, text colours and borders that aren't bound to the file's colour variables.
* **Sizes not from variables**: text sizes, gaps and corner radii not bound to number variables named like `Text size/…`,
  `Space/…` and `Radius/…` (off-scale values show the nearest one).
* **Images without a picture.**

Click a line to go to the layer. Where a variable already has exactly that value, **Use …** binds the layer to it (**Fix N**
does a whole group; Ctrl+Z undoes it). **Ask for review** shows how many checks are open; they never stop you sending.
Linked library pages are checked in their own file.

## Importing a website

**Import a website** (on the file list) starts a project from a live site. Enter its address and how many pages to bring
(1 to 10: that page, then the pages its menu links to, then its other links on the same site). Atelier's server opens each
page in a headless Chrome or Edge at 1440, 768 and 375 pixels wide and makes a new file (a draft; nothing is approved):

* **A page per web page**, each with one responsive **Desktop** frame; the tablet and mobile layouts are its breakpoint
  overrides (look at them with the Desktop / Tablet / Mobile switch). Things only on small screens, such as a menu button, are
  hidden on desktop and shown at their width.
* **Editable layers**: boxes with their colours, borders, corner radii, shadows and gradients; texts with their font, size,
  weight and colour; pictures (downloaded into the file). **Inline SVG icons and logos are editable vectors**, with their
  fills, strokes, line ends and transforms: one vector for a one-colour icon, an Icon frame with a layer per colour
  otherwise; repeated cards keep their own icons as instance overrides. What Atelier can't draw (SVGs with gradients,
  patterns, masks, clip paths, filters, dashes, `<use>` or text, SVG files in `<img>`, video, maps, icon fonts, check
  boxes) is photographed and comes across as a fixed picture.
* **Auto layout** where a box's children are evenly spaced in a row or a column (at each width, so a row of cards that
  becomes a column on mobile is a row with a column override); elsewhere layers are placed where they were.
* **Components** on a **Components** page: headers, footers and navigation the pages share, and repeated siblings such as
  cards (instances keep their own texts and pictures as overrides).
* **Variables** in a **Site tokens** collection: the colours (named Background, Text, Brand, Accent, Border… where it can
  tell), text sizes (Body, L, XL…), gaps and corner radii the site uses; layers are bound to them.
* **Links** between imported pages become prototype clicks, so **Present** walks through the site.
* **Fonts**: an admin can tick **Add the fonts the site serves as brand fonts**; do that only if the fonts' licence allows it.
  Fonts from font services (and fonts the site doesn't serve) are listed so you can add them yourself.

Limits: a page stops 20,000 pixels down or at 3,000 elements; cookie banners are left out; pages behind a sign-in come out
as the sign-in page (the browser has a fresh, empty profile); text can wrap slightly differently where the site's font isn't
installed. It's a starting point to tidy, not a pixel-perfect copy.

Settings (`Atelier:Website`): `BrowserPath` (Chrome, Edge or Chromium; found in the usual places when empty), `MaxPages`
(10), `PageTimeoutSeconds` (30), `Enabled` (true), `AllowPrivateAddresses` (false). Every request the browser makes, and every
picture and font download, is checked first: only http(s) to public addresses, so an import can't read the server's own
network (10.x, 192.168.x, localhost, cloud metadata). Turn `AllowPrivateAddresses` on only to import a site on your own
network, on a server you trust. WebSockets are blocked, downloads are denied, and at most two imports run at a time.

## Importing from Figma

**Import from Figma** (on the file list) makes a new Atelier file from a Figma file: paste the Figma file's link and a Figma
personal access token that can read file content. The token is used for that request only and is never saved. The Figma
file isn't changed.

* **What comes across:** pages, frames, groups and sections (with auto layout: direction, gap, padding, alignment, hug/fill),
  rectangles, ellipses, text (font, size, weight, line height, alignment, colour), image fills, linear and radial gradients,
  strokes, corner radius, drop and inner shadows, layer and background blur, blend modes, components, **component sets as variant sets** (`Button` with `Type=Primary` becomes `Button / Primary`), instances
  with their text, colour, visibility and image overrides, **variables with their modes** (colours, numbers and text; aliases
  followed) and the layers bound to them, **mixed text styles** (bold, italics, underline, strike-through, colour and links in
  part of a text), **masks** drawn by their outline, and prototype clicks: go to a frame, overlays (with their position,
  backdrop and click-outside setting), back, close, web addresses, and smart animate.
* **Vectors and icons** (paths, boolean groups, stars, polygons, lines, arcs) come across as **editable vectors** with their
  fill, stroke, line ends and joins, and colour variables; a recoloured icon in an instance is an override. A boolean group
  becomes its result (one shape). A stroke-only line or path becomes its stroke's outline, filled with the stroke colour.
  Rotated vectors, and rotated rectangles and ellipses with a plain fill, are turned into their rotated outline.
* **As pictures:** what Atelier can't draw exactly (rotated frames, groups and text, luminance masks and see-through or image
  masks, skewed layers,
  vectors with gradient, image or several fills,
  a fill with an inside or outside stroke, angular and diamond gradients on shapes) is rendered by Figma and comes across as
  a fixed image (not a content field). Angular and diamond gradients on frames
  become radial; linear burn and linear dodge blend modes and wrapping auto layout are simplified. Instances of components from other Figma files become plain layers.
* **It's a draft:** importing approves nothing. Ask for a review as usual.
* **Linked to Figma:** the file header has **Figma ↗** (the source file) and each imported layer has **Open in Figma ↗** in the
  Design panel. **Update from Figma** reads the file again and makes this file's Figma layers match it, as live edits in the
  draft: layers are matched by their Figma id, layers added in Atelier stay (unless the Figma layer they're in is gone), and so
  do content fields, lists, slots and variant sets marked in Atelier. Changes made in Atelier to Figma layers are replaced.
  Pictures already fetched are reused.

**Variables without an Enterprise seat.** Figma's API only shares variables with Enterprise seats; on other plans the layers
come across without them. The **Atelier: export variables** plugin for Figma (`figma-plugin/`, or **Get the plugin** in the
import dialog) reads them on any plan and saves a JSON file in the same shape as Figma's API answer. Install it once in the
Figma **desktop app** (Plugins → Development → Import plugin from manifest), run it in the file (**Export** → **Download
file**, or **Copy**), and add the file under **Variables file** in *Import from Figma* or *Update from Figma*. Leave "Also
include library variables…" on when layers use team-library variables. A file says which Figma file it's from where Figma
lets the plugin know; one from another file is refused. An update without a variables file keeps the file's variables, and
the layers' links to them, as they are.

`Atelier:Figma:ApiUrl` changes where Figma's API is (only for testing against a stand-in); images must come over https.



Select a component (or a frame inside one) and use its **Pattern** section in the Design panel:

* **Variant set**: give components the same set name (and each a variant name), e.g. `Button` with `Primary` and `Ghost`.
  They publish as one component with variants; the top-left one on the canvas is the default.
* **Repeat for each item (list)**: on a frame whose children are the items. The first child is the item's design; every child
  is a sample item (matched to the first by position, so their layers can be named differently). Programs reading the library
  let people add, remove and reorder items.
* **Slot**: on a frame where people place other components. What's drawn inside is only a preview.

Atelier suggests patterns it spots: three or more parts of a component with the same shape (a list), an empty frame named like
*Content*, *Body* or *Slot* (a slot), and components named `Set / Variant` (a variant set). Each suggestion has **Make it …**
and **Not a pattern** (remembered on the layer). The *Ask for a review* dialog lists the ones still open; they never block a
review. In the library: list fields (`type: "list"`, `itemFields`, `items`) with `{{each:key}}` … `{{end:key}}` around the item,
`slots` with `{{slot:key}}`, and `variants` (key, name, html).



Vector/pen paths and boolean operations, rotation, constraints for layers in plain (non auto
layout) frames, component properties/variants, comments pinned on the canvas, plugins, and web fonts (the strict CSP allows
system fonts only). React export passes text overrides only; other instance overrides (colours, nested instances' texts)
are drawn on the canvas but not yet exported.
