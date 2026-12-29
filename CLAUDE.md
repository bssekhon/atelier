# Atelier — notes for working on this repo

- Separate product from Keystone CMS. Don't share code with it or mention it in the app.
- Don't use the word "figma" anywhere (code, UI, data, docs, comments) except for the Figma import itself, which names it because it
  reads Figma files (`Figma.cs`, `editor/Figma.tsx`, its buttons and links, `figmaId`/`figma` props, `Atelier:Figma`). Never describe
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
  {{text|src|alt|href:key}} and {{asset:id}}); Keystone's `DesignMarkup` checks exactly that shape, so change both together.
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
