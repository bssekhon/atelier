# Atelier — notes for working on this repo

- Separate product from Keystone CMS. Don't share code with it or mention it in the app.
- Don't use the word "figma" anywhere (code, UI, data, docs, comments) except for the Figma import itself, which names it because it
  reads Figma files (`Figma.cs`, `editor/Figma.tsx`, `figma-plugin/`, its buttons and links, `figmaId`/`figma` props, `Atelier:Figma`). Never describe
  Atelier as like Figma.
- Server: `src/Atelier.Server` (minimal APIs + one WebSocket per file). Engine: `src/Atelier.Core` (Document, FractionalIndex,
  Room/RoomManager, stores). SQL Server store: `src/Atelier.Data.SqlServer` (left out when building with `-p:AtelierOffline=true`).
- Editor: `web/` (Vite + React + TypeScript). `npm run build` writes to `src/Atelier.Server/wwwroot` (not committed).
  - `doc/model.ts` must keep the same rules as `Document.cs` (node types, what may contain what, reserved keys, instance checks).
  - `doc/fractional.ts` must match `FractionalIndex.Between` exactly.
  - `doc/layout.ts` is the single source of geometry for the canvas, the present view and exports.
  - `editor/controller.ts` holds editor state and actions; panels read from it. `window.atelier` exposes it for debugging.
- IDs: `[A-Za-z0-9:_-]{1,64}`. A box inside an instance has the ID `instanceId/path`; editing it writes `overrides[path]` on the instance.
- Checks: `dotnet test` (or the offline runner), `npm test`, `npx tsc --noEmit` in `web/`.
- Programs: `Mcp.cs` in Core (`AccessTokenService`, `LibraryService`, `AtelierMcpServer`); server `/mcp`, `/api/tokens`,
  `/api/files/{id}/library`. The editor builds libraries in `doc/library.ts` (`buildComponent`, `buildTokens`, slot syntax
  {{text|rich|src|alt|href:key}} and {{asset:id}}); Keystone's `DesignMarkup` checks exactly that shape, so change both together.
- `web/samples/mainline-health.js`: a sample design built through `window.atelier` (paste into the console of an open file).
- Roles and approval: `Roles` and `Site` in `Store.cs`; `Workflow.cs` has `Parts` (which part a node belongs to: "shared" or a
  site key; `Diff`, `Merge`), `SiteGuard` (passed to `Document.Apply` by the room; refuses edits outside a person's sites),
  `ApprovalStore` and `ReviewService`. Viewers' WebSockets get `Room.StaticInit` with the approved version, never the room.
  Client: `partOf` in `doc/model.ts` must match `Parts.OwnerOf`; `DocStore.mayChange` mirrors `SiteGuard`.
- Sites in a document: a `site` node (child of root; `siteKey`, `name`, `tokens` {varId: {modeId: value}}, `modes`) and pages
  with `site`. `variableValue` in `layout.ts` applies site tokens; `siteView` in `doc/library.ts` does the same for published
  tokens. Libraries are built from the approved version only (`editor/publish.ts`); the server checks `approvedVersion`.
- History: every `SaveApprovedAsync` keeps the version (history folder / `ApprovedHistory` table); `HistoryService` in
  `Workflow.cs` lists, diffs and restores (`ReplaceOps` puts draft parts back through `RoomManager.ApplyAsServerAsync`).
- Notifications: `Notifications.cs` (Core) decides recipients and stores the bell items; `Outbox.cs` (Server) sends email
  (SMTP, `Atelier:Email`) and webhooks (Slack text, Teams Adaptive Card, JSON) in the background.
- Patterns: `doc/patterns.ts` (`suggestPatterns`, `declineMark`; node props `cmsList`, `cmsSlot`, `variantSet`, `variantName`,
  `cmsNotPattern`), `buildComponent` (lists: first child is the item, samples matched by position; slots) and `mergeVariants`
  in `doc/library.ts`, grouping in `editor/publish.ts` (format 3). UI: `PatternSection`/`PatternHint` in `DesignPanel.tsx`,
  `Patterns` in `ReviewDialog.tsx`. The server checks list/slot/variant shapes in `LibraryService`.
- Figma import: `Figma.cs` in Core (`FigmaLinks`, `FigmaConverter` → nodes with `figmaId` and ids `fg-<figma id>`, instances
  last; `FigmaSync.Plan` diffs a draft against a fresh conversion, keeping `FigmaSync.AtelierOwned` props and non-Figma layers),
  `Figma.cs` in Server (`IFigmaApi`/`FigmaApi`, `FigmaImportService`: new file with an empty approved version; updates through
  `RoomManager.ApplyAsServerAsync`; root prop `figma` holds the source and fetched pictures). Routes `POST /api/files/figma`,
  `POST /api/files/{id}/figma/update`. UI: `editor/Figma.tsx`. Tests: `FigmaTests.cs` (sample Figma JSON).
- Variables without Enterprise: `figma-plugin/` (plain JS, no build) exports them in the REST `variables/local` shape plus
  `format: "atelier-figma-variables"`, `fileName`, `fileKey` (null unless Figma gives it). Both routes take `variables`; when
  given, the REST variables call is skipped. With no variables on an update, `FigmaConverter.Convert(…, kept)` carries the
  file's Figma collections/variables over unchanged so `FigmaSync.Plan` doesn't delete them or unbind layers. The plugin is
  embedded in the server and served as `GET /api/figma/plugin.zip`.
- Projects: `Project` and `FileVisibility` in `Store.cs` (a file is seen when it's in no project or a project the person sees:
  open, or private with them as a member, or they're an Admin); `DesignFile.ProjectId`; `ProjectService` in Server `Services.cs`;
  `/api/projects`, `PUT /api/files/{id}/project`. Endpoint filters on the `/files` and `/reviews` groups return 404 for any
  `{id}` the person can't see; the file and review lists, `/api/assets/{id}`, the WebSocket, MCP (`list_files`, libraries,
  assets) and `NotificationService` recipients check `FileVisibility` too, and `NotificationEvent.Private` keeps webhooks
  quiet. Any new route or tool that takes a file, review or asset id must check it. UI: `pages/Projects.tsx`, the sidebar in
  `Dashboard.tsx` (routes `/projects/{id}` and `/projects/none`), the crumb in `EditorPage.tsx`. Tests: `ProjectTests.cs`.
- Brand fonts: `BrandFont` in `Store.cs` (sniffed by bytes, family names limited so they're safe in CSS), stores keep the file
  apart from the list; routes `/api/fonts` (list), `/api/fonts.css`, `/api/fonts/{id}/file`, Admin POST/DELETE. Client:
  `doc/fonts.ts` (`loadBrandFonts`, `fontsRevision` — part of the canvas measurer's cache key and the controller's layout key,
  so text is measured again once faces load; `familyValue` = `"Family", <system fallback>`), `pages/Fonts.tsx`, the Font list in
  `DesignPanel.tsx`, `fontFaceCss` in the Code tab. `LibraryService.PublishAsync` sets the library's `fonts` from the components'
  CSS; MCP `get_font` serves only faces the library lists. Tests: `FontTests.cs`.
- Canvas comments: `Comments.cs` in Core (`CommentThread`/`CommentMessage`, `CommentService`; stored per file outside the
  document — `comments/<file>.json` / `CanvasComments` table — so never diffed, reviewed or approved). A thread is pinned to a
  top-level layer (`nodeId`, x/y from its top left) with `pageX`/`pageY` as the fallback when the layer isn't there. Routes
  under `/api/files/{id}/comments` (the files filter covers visibility); after each change `RoomManager.SignalAsync` sends
  `{"t":"comments"}` to the live room (`Sync.onSignal`), read-only views poll. Notifications `mentioned` / `canvas-comment` via
  `NotificationService.CanvasCommentAsync`. `/api/people?fileId=` lists who can see a file (Viewers may call it with a fileId).
  UI: `editor/Comments.tsx` (`CommentLayer` over the canvas, `CommentsPanel`), tool `comment` (C). Tests: `CommentTests.cs`.
- Linked libraries (components shared across files): `Libraries.cs` in Core (`LinkedLibraries`: a source's approved shared
  top-level components and all collections are copied with ids `LocalId(source, id)` = `lb<8 hex>-<id>`, onto a page with
  `library: {fileId, name, version, assets}`; collections carry `library` too; references (componentId, vars, modes,
  override paths, assetId) are remapped; `Build` diffs the copy like `FigmaSync.Plan`, keeping removed copies still used;
  `LibraryGuard` refuses people's edits to copies, combined with `SiteGuard` through `Guards` in the WebSocket). Server
  `Libraries.cs` (`LibraryLinkService`: sources, list with latest approved version, link/update, unlink; pictures copied into
  the file) and routes `/api/files/{id}/libraries…`. Client: `librarySource` in `doc/model.ts` + the check in `DocStore.change`
  mirror the guard; `editor/Libraries.tsx` (dialog, update banner); `publish.ts` leaves library copies out. Tests:
  `LibraryLinkTests.cs`.
- Responsive layouts: `doc/responsive.ts` (breakpoints from the root's `breakpoints` or the defaults; `BP_PROPS`, the layout
  properties a breakpoint may change; `atBreakpoint`; `constrain` / `constraintOps`; `cssDiff` + `mediaQuery`). Layers carry
  `constraintX`/`constraintY` and `bp: {tablet: {...}, mobile: {...}}`; top-level frames/components `responsive`. `Layout`
  takes a breakpoint and applies `bp` itself, and in plain frames places layers by their constraints against the size the
  frame was designed at (`designSize`: the component's for an instance, the stored size otherwise; a layer with its own `bp`
  x/y isn't moved). `DocStore.setBreakpoint` gives a view: inside responsive roots `get`/`children` return values at that
  breakpoint and `change()` (`rewrite`) moves `BP_PROPS` into `bp[id]` (equal to base: cleared); `base(id)` is the stored node.
  In the base design `rewrite` also adds `constraintOps` when a plain frame's w/h change. Exports run a base `Layout` and one
  per breakpoint and diff the CSS; `publish.ts` adds `breakpoints` to components (checked in `LibraryService`). Tests:
  `doc/responsive.test.ts`.
- Gradients, effects, blend: `doc/effects.ts` (`effectsOf` reads the old single `shadow` as a drop shadow; `canvasPaint`,
  `linearLine` (CSS's gradient line), `gradientCss`, `effectsCss`); `fill.gradient` {type linear|radial, angle, stops
  [{pos, color #rrggbb[aa]}]} with `fill.color` = first stop; `effects` [{type drop|inner, x, y, blur, spread, color} |
  {type layer-blur|bg-blur, radius}, hidden?]; `blend` a CSS mix-blend-mode. Editing effects writes `effects` and clears
  `shadow`. A variable bound to fill makes it solid (`layout.ts`). `render.ts` draws shadows from an off-page copy, inner
  shadows from a ring, background blur by blurring the canvas under the shape. Figma import maps them (`Gradient`, `HexA`).
  Keystone's CSS checks already accept the output (its test `Gradients_shadows_blurs_and_blend_modes_pass_the_css_checks`).
- Website import: `Website.cs` in Core (`WebsiteConverter`: captures at "" (1440), "tablet" (768) and "mobile" (375) matched by DOM
  path `p`; wrappers that draw nothing and hold one child in the same place are dropped; `StackOf` turns children into auto layout
  only when they're evenly spaced at that width (else absolute, with `layout: none` as a breakpoint override); components from
  shared header/footer/nav (`TopLandmarks`) and repeated siblings (`Sig`), instances get overrides and every breakpoint's own w/h
  so the component's `bp` isn't used; tokens bind `vars` except where an instance overrides that prop; a layer that only shows
  at smaller widths, and everything inside it, takes its base position from the first width it shows at (`Layouts`' `baseBp`);
  fonts are listed from pages and components). Server: `website-capture.js`
  (embedded; runs in the page, read-only), `WebsiteBrowser.cs` (headless Chrome/Edge over the DevTools protocol with no packages;
  `AddressGuard` checks every request through Fetch.requestPaused, WebSockets blocked, fresh profile deleted after),
  `Website.cs` (`WebsiteImportService`: pages, shots via `ShotsToTake`/`ShotKey`, pictures and fonts downloaded with redirects
  checked hop by hop). Route `POST /api/files/website`, `GET /api/website/status`. UI: `editor/Website.tsx`. Tests: `WebsiteTests.cs`
  (one drives a real browser against an in-process site when one is installed). Known gap: DNS could change between the guard's
  lookup and the browser's (rebinding); `AllowPrivateAddresses` stays off on shared servers.
- Design checks: `doc/checks.ts` (`runChecks(doc, measurer)` on the base design: unbound colours/sizes with a `fix` when a
  variable has that exact value (number variables matched to props by name, `HINTS`), contrast from `Layout` boxes with
  `backdrop` (earlier overlapping siblings, then ancestors; pictures, gradients and see-through fills aren't judged), small
  text, empty images; instances are checked through their drawn boxes only). Controller: `checks()` (cached by revision and
  `fontsRevision`; reads `store.base` so a breakpoint view doesn't change them), `checkCount`, `fixChecks` (binds `vars`, one
  undoable change), `showIssue`. UI: `editor/Checks.tsx` (tab `checks`), `ChecksNote` in `ReviewDialog.tsx`. Tests: `doc/checks.test.ts`.
- Design assistant: `Assistant.cs` in Core (`DesignContext.Build`: outline of the page, components, variables and the selection
  within a budget; `DesignEdits.Translate`: the model's edits (create/instance/update/move/delete with made-up `ref`s and
  `after` siblings) → real ids (`ai<hex>`), fractional keys, overrides for `instance/path` ids, each applied to a copy with the
  person's guard so a bad proposal fails with "Edit N: …"). Server `Assistant.cs` (`DesignAssistant`: Messages API over plain
  HTTP, client "anthropic", forced tool `edit_design`, one retry with the error, never applies anything; `Atelier:Ai:*`).
  Route `POST /api/files/{id}/assistant` (rate limit "ai"), `GET /api/assistant/status`. UI: `editor/Assistant.tsx` (panel over
  the canvas; Apply = `ctl.change(ops)`, so permissions, breakpoints and undo work as for any edit). Tests: `AssistantTests.cs`.
- Vectors: node type `vector` (`path` = SVG path data in its own 0…vw × 0…vh box, stretched to w×h; `fillRule`, `strokeCap`,
  `strokeJoin`; stroke centred, fill optional). `Document.CheckProps` and `checkPath` in `doc/model.ts` allow only path
  characters. `doc/path.ts` (parse all commands to M/L/C/Z, transform, bounds, flatten, anchors ↔ segments, `normalize`);
  `render.ts` traces it; `export.ts` `vectorSvg`/`vectorPathCss` (inline svg + `-p` path class, `vector-effect:
  non-scaling-stroke`), used by HTML/React/library output; Keystone's `DesignMarkup` allows exactly that svg/path shape, so
  change both together. Editor: `editor/vectors.ts` (pen, point editing, `convertToVector`, `combine` with `polygon-clipping`,
  `importSvg`: handlers stripped from the text before parsing, then only shape tags kept, measured in an off-page copy);
  controller `pen`/`pathEdit`; Canvas draws both overlays; `VectorSection` in `DesignPanel.tsx`. Tests: `doc/path.test.ts`,
  `DocumentTests.Vectors_take_path_data_and_nothing_else`. Figma import: the file is fetched with `geometry=paths`;
  `FigmaConverter.VectorGeometry` uses `fillGeometry` (stroke centred) or, for stroke-only layers, `strokeGeometry` filled
  with the stroke colour (`_outlined`, also used for instance overrides); `FigmaPaths.Normalize` moves outlines to their box
  (measured on curve extrema). Rotated vectors/rectangles/ellipses: `FigmaConverter.Turn` reads relativeTransform (a plain
  turn only; scale or skew → null) with the translation that puts the turned size box at absoluteBoundingBox's origin, and
  `Normalize(paths, turn)` turns every point (parents are never rotated here: a rotated frame or group is a picture).
  Masked layers and non-solid or several paints stay pictures. Test:
  `FigmaTests.Vector_layers_become_editable_vectors_from_their_outlines`. Website import: `website-capture.js` `vectorOf`
  turns an inline `<svg>`'s shapes into path data in the SVG's own box (its own `parseD`/`arc`, same rules as `path.ts`;
  element transforms via getScreenCTM, stroke widths scaled), or null (gradients/patterns via url(), clip paths, masks,
  filters, markers, dashes, `<use>`, text, images, >60 shapes) so it's photographed; `WebsiteConverter.Vector` makes one
  vector or an Icon frame of full-size vectors (`Fixed` 0,0,-1,-1), merging neighbouring opaque nonzero shapes with the
  same look; `path` is an instance override (repeated cards' icons). `Document.CheckProps` and `checkOverridePaths` check
  paths inside instance overrides too. Tested by the real-browser `WebsiteTests` import (icons, a transformed logo, a
  gradient badge that stays a picture).
- Mixed text styles: `doc/runs.ts` (`TextRun` {start, end, fontWeight?, italic?, underline?, strike?, color?, href?}; runs are
  sorted, don't overlap and each changes something — `normalizeRuns`; `applyStyle`, `shiftRuns` (typed text takes the style
  before it), `checkRuns` = `Document.CheckRuns`, which also checks runs in instance overrides; colours and links reach
  published markup). `Layout.text` wraps and measures by offsets with each run's font (`runFont`); `TextLine.start`;
  `render.ts` draws a line piece by piece; `textMarkup` in `export.ts` (spans/links with `-rN` classes, tspans in SVG).
  Library: a text with runs is a `rich` field (`richHtml`: strong/em/u/s/a, the CMS's rich text allowlist; colours dropped)
  with `{{rich:key}}`, or, when Fixed, spans whose links are link fields. Keystone fills `{{rich}}` with `RichText.ToHtml`.
  Editor: `editor/TextEditor.tsx` (contenteditable plaintext-only, drawn from the model after each input, caret by offset,
  its own undo; the bar). Figma import: `FigmaConverter.Runs` from characterStyleOverrides/styleOverrideTable.
- Masks: `mask: true` on a rect, ellipse, vector or frame: not drawn; clips the later siblings up to the next mask
  (`drawBoxes` in `render.ts`, `isMaskBox`/`maskOf`/`maskCss` in `export.ts` → `clip-path: path(…)` in `cssFor`, `<clipPath>` in
  SVG; generators skip the mask). Checks ignore masks as backdrops. Figma: `MasksEditable` (outline/opaque solid alpha masks;
  else the group stays a picture).
- Prototype: `Interaction.action` navigate (default) | overlay (`position`, `closeOutside`, `backdrop`) | back | close | url
  (`url` checked by `PROTOTYPE_URL` = `Document.LinkPattern`; `to` is "" for back/close/url). Transition `smart`:
  `doc/smart.ts` `smartFrame` (layers matched by type and name path). `pages/Present.tsx` keeps overlays and a history that
  plays back reversed. Figma: `Interaction` + `OverlaySettings` (overlay settings live on the overlay's frame).
- Motion: `doc/motion.ts` (`LayerMotion` {appear {on load|view|repeat, pose, duration, delay, ease}, hover/press {pose,
  duration, ease out|spring}, scroll {from, to} (tokens s0./s1., Motion's scroll() over 'start end'→'end start';
  `scrollProgress`), stagger ms on a parent (token g; `staggerDelay`: index among siblings with appear)};
  `checkMotion` = `Document.CheckMotion`; `motionAttr` writes `data-motion` — grammar `MOTION_ATTR`, which Keystone's
  `DesignMarkup.MotionRe` checks, so change both together; `poseAt`/`ease` for the canvas; `motionRuntime(from)` for exports).
  `render.ts` takes `DrawOptions.pose` (translate/rotate/scale about the centre, opacity, blur). Editor: `MotionSection` in
  `DesignPanel.tsx`, `ctl.previewMotion` + `previewPose` in `Canvas.tsx`; Present: `poseFor`/`watchView`/`gesture`.
  Exports: `motionAttrOf` in `export.ts` (HTML `motion.js`, React `motion-runtime.js` + `useDesignMotion`), library.ts.
