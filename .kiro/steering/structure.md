# Slatebase — Project Structure

Orientation on module/folder level. Per-file detail belongs in the code (docstrings) and in `docs/*.md`; use
`code`/search tools to find individual files. Specs: `.kiro/specs/<name>/` (only the ones that still exist).

## Top-Level Layout

```
backend/          — Node.js REST API server (Hono)
frontend/         — React SPA (Vite)
shared-contracts/ — Types, Zod schemas and pure logic shared by backend and frontend (file: dependency)
docs/             — Project documentation (see below)
.kiro/specs/      — Feature specifications and design docs
.kiro/steering/   — Steering rules for AI assistants
```

Test/coverage config lives per package: `backend/vitest.config.ts` and the `test` block in
`frontend/vite.config.ts`. Both pin `include: ['src/**/*.{ts,tsx}']` explicitly and exclude
`dist/**` from test discovery. Thresholds are a regression baseline — rules in `quality.md`.

`docs/`: `MCP.md` (MCP endpoint + tools), `VAULT-ROUTE-AUTHORIZATION.md` (vault route access levels),
`SECURITY-AUDIT.md`, `ACCESSIBILITY-AUDIT.md`, `PLUGIN-COMPAT.md` / `PLUGIN-COMPAT-COUPLING.md` (Obsidian plugin
compatibility), `app-json.md` (`.obsidian/app.json` keys), `hotkeys.md`.

`shared-contracts/src/`: `bases/` (`.base` parser/serializer, expression/formula engine, filter evaluation — used by
the frontend and the backend MCP `query_base`), `timeline/` (Google timeline parse/day files/GeoJSON/edit ops),
`*-config.ts` + `config-table.ts` (key tables for `.obsidian/*.json` files: app, appearance, graph, bookmarks, hotkeys,
workspaces), `explorer-sort.ts`, `search-fold.ts` (accent-insensitive search folding), `template-placeholders.ts`
(`renderTemplatePlaceholders`, used by backend and frontend), `plugin-limits.ts`, `vault.ts`. See
`shared-contracts/README.md`. Install/packing rules for consumers: `tech.md`.

## Backend (`backend/src/`)

Layering: Config → Logger → Vault (data access) → Business → API (controllers/routes). `index.ts` is the composition
root (manual DI, server startup, scheduler/cleanup lifecycle).

| Folder | Purpose / key files |
|---|---|
| `index.ts`, `version.ts`, `deletion-hooks.ts` | Composition root; `getVersion()` (env → version.json → 'development'); hooks run on vault/user deletion |
| `config/` | Zod-validated config (file + env overlay); defaults in `backend/config/default.json` |
| `logger/` | Pino logger behind `ILogger`; `log-store.ts` = in-memory ring buffer for the admin log viewer |
| `shared/` | Cross-cutting utilities. **`json-file-store.ts`**: `writeJsonFileAtomic` (temp→rename, Windows EPERM/EACCES retry), `JsonFileStore<T>` (one file), `KeyedJsonFileStore<T>` (one file per key) — the standard for new JSON persistence. `async-mutex.ts` (`AsyncMutex`, `KeyedMutex`), `sliding-window-rate-limiter.ts` (generic), `guarded-fetch.ts` (host allowlist re-checked per redirect, size limit — use for every outbound fetch), `appearance-file.ts` (shared lock for `appearance.json`), `obsidian-config-file.ts`, `fs-retry.ts`, `fs-utils.ts`, `semver.ts` |
| `vault/` | `VaultReader`/`VaultManager`, path utilities (traversal checks), `registry.ts` (`vaults.json`), `mime.ts` (extension→MIME for REST and MCP) |
| `vault-contents/` | `MarkdownContentService`: text of all visible notes of a vault in one read (`GET /vaults/:vaultId/markdown-contents`, limits 10 000 notes / 32 MB). Fills the plugin compat `metadataCache` at startup (`plugins/compat/metadata-cache-prime.ts`) |
| `business/` | `VaultService` (orchestrates vault ops), vault-name validation, `unique-filename.ts` |
| `auth/` | `AuthService`/`SessionStore` (session reads distinguish "provably gone" from transient read errors EPERM/EBUSY; only the former deindexes), `middleware.ts` (auth, CSRF, `isPublicAuthPath`/`isPublicSharePath` bypasses), `ratelimit.ts` (login), **`session-write-rate-limit.ts`** (per-user write limit, `EXPENSIVE_ROUTE_RULES` table, mode `log-only`/`enforce`/`off` via `SLATEBASE_WRITE_RATE_LIMIT_MODE`), `csrf-secret.ts`, `sse-ticket-store.ts` (one-time SSE tickets), `cookies.ts` |
| `user/`, `audit/` | `UserService`/`UserRepository`/`RoleService`; `AuditService`/`AuditLogger` (append-only JSONL) |
| `api/` | One `*Routes.ts` per feature (see below), `index.ts` (VaultController, error mapping), `access-check.ts`, `client-ip.ts` (trusted-proxy aware), `request-id.ts`, `vaultChangeEvents.ts` (`publishVaultChange()` for changes outside the file API), `sseRoutes.ts` |
| `chat/` | `ChatService`, conversation/message/unread stores, rate limiter |
| `mcp/` | MCP server: token store/service (`KeyedJsonFileStore` for tokens and per-user index), `tool-handlers.ts` (vault tools incl. `query_base`; move/rename run link migration; binary via `encoding: 'base64'`; `mcp.maxFileSize` 16 MB), `handlers.ts` (resources), `regex-engine.ts` (RE2 for `.base` regex), `server-factory.ts`, rate limiter. See `docs/MCP.md` |
| `oauth/` | OAuth authorization server for the MCP endpoint (toggle `mcp-oauth`; spec `.kiro/specs/mcp-oauth/`): clients/grants store, single-use auth codes (PKCE S256), refresh rotation with replay revocation, issuer from admin setting only (never from a header) |
| `search/` | `SearchService` (plain/regex, multi-vault, operators `path:`/`file:`/`tag:`/`property:` via `query-parser.ts`), `ReplaceService` (atomic, max 100 files), `regex-safety.ts` (ReDoS guard), `glob-match.ts` |
| `link-index/` | `LinkIndexService` (links, tags, properties, graph, backlinks; JSON v2 persistence, prunes missing files at rebuild), extractors (wikilink/tag/property/canvas), `link-match-resolver.ts` (backend port of the frontend wikilink resolution), `link-migration-service.ts` (rewrites wikilinks after rename/move) |
| `property-type/`, `vault-config/`, `preferences/` | Property types (the types themselves live in `.obsidian/types.json`; only the options allowed values/date format stay in `.slatebase/property-types.json`); per-vault config (`.slatebase/config.json`, template/daily-note folders come from `.obsidian/templates.json`/`daily-notes.json`); per-user preferences (recent files, bookmarks, keybindings, UI settings, per-vault settings as opaque JSON; `mutate()` prevents lost updates) |
| `obsidian-config/` | Typed access to `<vault>/.obsidian/*.json` (app, appearance, graph, bookmarks, hotkeys, workspaces, templates, daily-notes). The vault is the single source of truth; unknown keys are kept; `deviation-reporter.ts` logs real-file deviations once. Routes via the shared factory in `api/obsidianConfigRoutes.ts` |
| `plugin/`, `plugin-store/` | Installed plugins (files in `<vault>/.obsidian/plugins/<id>/`, registry server-side; `PluginService` mirrors activation into `community-plugins.json`) vs. community marketplace (GitHub releases, cache, update checker). Not the same thing |
| `snippets/`, `themes/`, `theme-store/` | CSS snippets and Obsidian themes (vault content under `.obsidian/`; symlinks never followed; `appearance.json` edits under a mutex) and the theme catalog (toggle `obsidian-theme-store`) |
| `feature-toggle/` | Registry + service + store (`features.json`, env overlay) and `createFeatureGuard()` middleware (403 when disabled) |
| `realtime/` | SSE: `ConnectionManager`, `EventBus` (targeting, rate limit, replay buffer), `PresenceService` |
| `trash/`, `version/`, `template/`, `statistics/`, `cleanup/`, `activity/` | Soft-delete (per-vault `KeyedMutex`), file versions, templates, vault statistics, periodic `CleanupJob` (trash purge, version prune, activity purge), per-vault activity log (JSONL under `.slatebase/activity/`, 60 s coalescing for `note.edited`, fire-and-forget recording) |
| `shared-secrets/`, `keychain/` | `ModuleSecretStore` (AES-256-GCM per value, `data/module-secrets/<vaultId>/<moduleId>/`) — the one place for at-rest credentials of git-sync, mail-import, calendar OAuth, timeline key; vault keychain on top of it (plugins can read it, so server credentials never go there) |
| `git-sync/` | Per-vault git sync (toggle `git-sync`): `GitCli` (argument arrays only, never a shell string), sync engine, scheduler, `sync-side-effects.ts` (trash/version/activity/link-index effects after a merge) |
| `mail-import/`, `calendar/` | IMAP import into Markdown notes and read-only calendar (toggles `mail-import`, `calendar`); mail-import is per user (config, status, import memory, secrets and OAuth apps keyed by the owner's user id; each account names an own target vault); calendar is per user too (accounts and OAuth app keyed by the user id, no target vault; client id in `data/calendar/oauth-apps/<userId>.json`, secret encrypted) |
| `account-sweep/` | `OrphanAccountSweep`, run once at startup (in `index.ts`, before the server listens): removes calendar/mail-import accounts whose secret is missing (older than 10 min), secrets and mail statuses whose account is gone. Only ENOENT proves absence; an unreadable or corrupt file skips that user with a warning. A missing secrets file counts only while the `module-secrets` root is readable, and a run that would remove all accounts of an owner or of the module removes none (warning with the count). A mail account whose vault was deleted is kept on purpose (switched off). After a half-finished mail-import migration the sweep may drop an owner-side config before its secret was copied; the retry re-imports it from the vault-keyed copy, so nothing is lost. Legacy vault-keyed config files are swept like owners |
| `timeline/` | Google Maps timeline import → one markdown file per day, per user with an own target vault (toggle `timeline`); pure logic in `shared-contracts/src/timeline/`; geocoders via `guarded-fetch` |
| `whatsapp/` | WhatsApp link per user (toggle `whatsapp`, cold, default on; docs `docs/WHATSAPP.md`): `session.ts` (one Baileys socket per user: QR pairing, reconnect with backoff, `messaging-history.set`/`messages.upsert` into the store), `auth-store.ts` (login keys, one AES-256-GCM encrypted file per key under `data/whatsapp/auth/<userId>/`), `chat-store.ts` (chat list + one JSONL per chat under `data/whatsapp/chats/<userId>/`), `normalize.ts` (message -> small record), `media.ts`/`media-store.ts` (media allowlist and quota store), `importer.ts` (one folder per chat, one note per day, append-only, imported ids remembered), `config-store.ts` (per user, names the own target vault), `service.ts`, `owner-data.ts`. Routes in `api/whatsappRoutes.ts`. Sends only on an explicit click |
| `owntracks/` | OwnTracks phone feed -> one markdown file per day plus a daily-note block (toggle `owntracks`; docs `docs/OWNTRACKS.md`): `parse.ts` (message -> point), `analyze.ts` (stays/legs), `render.ts` (marker regions), `point-store.ts` (JSONL per day), `config-store.ts` (per user: `data/owntracks/config/<userId>.json`, names the own target vault), `service.ts` (debounced day writes, status; writes only into the user's current target), `token.ts`/`secrets.ts` (hash only, scope id = user id), `vault-access.ts`, `owner-data.ts` (deletion hooks), `migrate-to-owner.ts` (startup move from `.slatebase/owntracks.json`). Routes in `api/owntracksRoutes.ts`; public path `isPublicOwnTracksPath` in `auth/middleware.ts`. No code shared with `timeline/` |
| `error-report/` | Error reports from browsers and the server's own log (toggle `error-reporting`; spec `.kiro/specs/error-reporting/`): `ErrorReportStore` (daily JSONL + summary under `data/error-reports/`, size cap, retention via `CleanupJob`), second scrubbing layer, `backend-tap.ts` (mirrors logger `error` lines through `AppLogger.setIssueSink`). Intake `POST /error-reports` and admin read/resolve routes in `api/errorReportRoutes.ts`; admin-only MCP tools in `mcp/error-report-tools.ts` |
| `account/` | Passkeys (WebAuthn; `Origin` header is the gate, never Host) and mail recovery/verification (toggles `passkeys`, `mail-recovery`); spec `.kiro/specs/passkeys/` |
| `public-share/` | Public share links (toggle `public-shares`): token shown once, only hash stored; embeds resolved server-side; assets pass `assertRealPathInsideVault` |
| `transcription/`, `spellcheck-dictionary/`, `release-info/`, `welcome-vault/`, `upload/`, `import/` | Whisper dictation (audio never persisted), per-vault personal spellcheck words, GitHub release list, tutorial vault copy, upload errors, file/folder import |

Route modules in `api/` (all under `/api/v1`, details and access levels: `docs/VAULT-ROUTE-AUTHORIZATION.md`):
auth/user/admin/account/passkey, vault + share + search + trash + file versions + templates + upload + statistics,
graph/properties/property-types/bases/activity, plugins + plugin-store + snippets + themes + theme-store,
`*-config` routes (app, appearance, graph, bookmarks, hotkeys, workspaces), preferences, vault-config, keychain,
git-sync, calendar, mail-import, timeline, public shares (management + anonymous reader at `/api/v1/public/s`),
MCP (`mcpRoutes`, `mcpTokenRoutes`, `mcpWellKnownRoute`), OAuth (`oauthRoutes`, `oauthMetadataRoutes`), proxy
(SSRF-protected CORS-free proxy for plugin `requestUrl`), transcription, releases, version, welcome-vault, health
(`/healthz`, `/readyz` at the app root), SSE (`/events`).

Runtime data is under `backend/data/` (see Data Storage); welcome vault templates under `backend/assets/templates/`
(`welcome-vault/` DE, `welcome-vault-en/` EN).

## Frontend (`frontend/src/`)

| Folder / file | Purpose / key files |
|---|---|
| `main.tsx`, `App.tsx`, `types.ts`, `index.css` | Entry; root component (3-panel layout, routing, resize; ErrorBoundary around `PluginProvider` so plugin bugs don't unmount the app; `PluginProvider` is mounted *inside* `AppContent`, so `usePluginContext()` cannot be called there); shared types; design tokens (CSS custom properties, dark mode) |
| `api/` | `ApiClient` (`IApiClient` + fetch). A 401/CSRF failure triggers one shared session probe (`alive`/`dead`/`unknown`); only a real 401 counts as dead |
| `i18n/` | `de.ts` (source of truth for `TranslationKey`, default), `en.ts` (must mirror), `useTranslation` |
| `state/` | Reducers + providers + action creators per domain (auth, tabs, panes, chat, search, features, realtime, settings, canvas, panels, document panel data), module-level **bridges** between providers (`realtime*Bridge`, `revealFileBridge`, `fileOpBridge`, `openInSplitBridge`, `linkCountsBridge`, `activeCanvasBridge`, …), and client stores (`favoritesStore`, `recentFilesStore`, `keybindingsStore`, `userSettingsStore` account-wide, `vaultSettingsStore` per user *and* vault, `vaultAppConfigStore`, `workspaceStore`, `toolbarStore`), plus the vault-file-backed stores `keybindingsStore.ts` (`.obsidian/hotkeys.json`) and `workspacesStore.ts`/`obsidianLayout.ts` (`.obsidian/workspaces.json`). Notables: `tabContext.ts` is a bridge to the *active* pane when a `PaneTreeProvider` is above (standalone fallback for tests); `paneTreeState.ts` = split-pane reducer that delegates tab changes to the unchanged `tabReducer`; `tabState.ts` `TabMode` is `'source' \| 'live-preview' \| 'reading'`; `preferenceSync.ts` = bookkeeping for stores mirroring `data/users/<id>-preferences.json` |
| `hooks/` | `use*` hooks (global shortcuts, workspace restore, resize, drop zone, status bar, breakpoints, word/cursor stats, per-vault setting wrappers over `vaultSettingsStore`). Prefer a new `hooks/use*.ts` over adding another `useEffect` block to `AppContent` |
| `utils/` | Pure helpers: path/filename validation, fuzzy match, `searchFold` (re-export from shared-contracts), `frontmatterWriter.ts` (custom YAML writer; `null` writes bare `key:`), `templatePlaceholders.ts`, `simpleMarkdownToHtml.ts` (URL-sanitizing, for untrusted external Markdown), `pluginIcon.ts` (one resolution path for plugin icons), `imageResize.ts`, `dicebear.ts` |
| `editor/` | CodeMirror 6: `CodeMirrorEditor.tsx` (React wrapper), `theme.ts`, `formatting.ts` (driven by the command palette), `folding.ts`, `editor-context-menu.ts`, `plugin-extensions.ts` (per-plugin Compartments + active editor container), `editor-state-fields.ts`, `state-store.ts` (per-tab state), `suggest/` (link/tag/property completion), `live-preview/` (cursor-aware decorations, widgets, `live-preview-extension.ts`), `spellcheck/` (own nspell worker pipeline; the DOM `spellcheck` attribute stays `"false"`), `dictation/` (plain `MediaRecorder`, feature `voice-transcription`), `slash/` (internal `EditorSuggest` slash menu delegating to core commands) |
| `plugins/` | Markdown pipeline: micromark/mdast extensions + remark plugins per syntax (`wikilink/`, `embed/`, `callout/`, `tag/`, `block-ref/`, `math/`, `highlight/`, `footnote/`, `breaks/`), `link-resolver.ts` (wikilink resolution, same-folder → shortest path → alphabetical), `inline-html.ts` (safe inline-HTML allowlist shared by Live Preview and reading view), `highlight-colors.ts` (single source for highlight colors), `appearance/` (snippet/theme injectors, `theme-bridge.css`), and **`compat/`** (below) |
| `components/` | UI, see below |
| `error-reporting/` | Browser error collector: `collector.ts` (hooks console/window errors), `noise-rules.ts` (the sieve, one table), `fingerprint.ts`, `scrub.ts`, `queue.ts` (merge, rate limits), `transport.ts` (10 s batches, `pagehide` flush). Started by `hooks/useErrorReporting.ts` while the feature is on; `ErrorBoundary` reports through `reportBoundaryError` |
| `canvas/`, `bases/`, `companion/`, `call/`, `deep-link/`, `oauth/`, `account/`, `public-share/` | Canvas model (parser/serializer, passthrough of unknown fields); Bases frontend (re-exports the engine from shared-contracts; `runBaseQuery` fetches rows, then filters/limits **client-side**); companion creature (pure state machine + controller, SVG, overlay; per user *and* vault; spec `.kiro/specs/companion/`); 1:1 WebRTC call; deep links `/open?vault=&file=` (spec `.kiro/specs/deep-links/`; pending target survives login in `sessionStorage`); MCP OAuth consent (`/connect`); passkey/mail-recovery client and landing pages (`/reset-password`, `/verify-email`, rendered before the auth gate); public share reader/dialogs |

### `plugins/compat/` — Obsidian plugin compatibility layer (see `docs/PLUGIN-COMPAT.md`, `docs/PLUGIN-COMPAT-COUPLING.md`)

- `install-globals.ts` — installs `window.obsidian` + DOM/window globals; registration order: DOM patches → real API → `obsidian-api-extensions` → `fallback-shims` (last, real shims win). Holds the single view/modal class chain (Component → View → ItemView → … → MarkdownView; Modal → SuggestModal → FuzzySuggestModal), wrapped to support native and ES5-downleveled `extends`. Node `Buffer`/`path` shims are installed here, before bundle evaluation. NB: `window.app` here is a hand-built plain object, not the Proxy-wrapped `AppShim` — a method missing there breaks plugins that grab `window.app` directly.
- `plugin-loader.ts` / `plugin-registry.ts` / `sandbox.ts` / `settings-manager.ts` / `plugin-context.ts` — bundle evaluation + lifecycle (async `onload`/`onunload` contained via `async-lifecycle.ts`; unload awaited ≤ 3 s), registry state, vault isolation/network allowlist, per-plugin per-vault `data.json`, `PluginProvider`.
- `shims/` — `app-shim`, `vault-shim` (patches the local directory-tree snapshot immediately so sync cache APIs don't answer stale), `vault-adapter-shim`, `workspace-shim` (real panes via `pane-split-bridge`), `metadata-cache-shim` (parsing delegated to **`metadata-parser.ts`**, the single producer of `CachedMetadata`), `file-manager-shim`, `markdown-renderer-shim`. Shims are wrapped in a Proxy that logs undocumented API access into `api-gap-registry.ts` (`window.__slatebasePluginApiGaps()`).
- **`log.ts`** — severity convention: `debug*` = deliberate compat trade-off, `warn*` = real gap; `*Once` variants dedupe. Intentional no-ops must log (pinned by `deliberate-noops.test.ts`).
- **`core-commands.ts` / `core-commands-app.ts` / `core-command-i18n.ts`** — Obsidian's built-in `editor:*` and app-level commands registered against `CommandRegistry` (IDs fixed; only labels localized).
- Registries/bridges: `command-registry`, `view-registry`, `file-view-registry`, `ribbon-icon-registry`, `status-bar-registry`, `setting-tab-registry`, `code-block-processor-registry`, `embed-registry`, `file-explorer-dom-registry`, `editor-suggest-*`, `hover-link-bus`, `tab-view-bridge`, `pane-split-bridge`, `plugin-menu-bridge`, `plugin-event-bridge`.
- Graph and popovers: `graph-engine.ts` (Obsidian's graph engine/renderer for plugins, backed by `GraphView.tsx`: node events through the engine prototype, `getOptions`/`setOptions` on graph.json, `updateSearch`), `hover-popover.ts` (real `HoverPopover`), `leaf-editor-bridge.ts` (a note opened in a leaf of a plugin-owned split, e.g. Hover Editor, is drawn by `components/PluginLeafEditors.tsx` through a portal).
- Other: `setting-tab.ts` (Setting/SettingGroup/Plugin classes), `declarative-settings-renderer.ts`, `obsidian-api-extensions.ts` (Events, Scope/Keymap stack, SecretStorage over the keychain API, `OBSIDIAN_API_VERSION`), `editor-shim.ts` (create via `EditorShim.create()`), `css-injector.ts` (scoped `[data-plugin-id]`; host classes from `body-classes.ts` stay unscoped prefixes), `obsidian-compat.css` (~590 Obsidian CSS vars mapped to tokens) + `obsidian-components.css` (classes plugin CSS writes against), `compatibility-analyzer.ts`, `lucide-icons.ts`, `platform-detection.ts`, `menu.ts`, `global-extensions.ts`.

### `components/`

- App chrome: `StatusBar`, `UserMenu`/`UserAvatar`, `SidebarToolbar`, `TabBar`, `Breadcrumb`, `NavigationControls`, `ErrorBoundary`, `ConfirmModal`/`InfoModal`, `ToastNotification` (module-level `showToast()`), `GlobalTooltip`, `CommandPalette`/`QuickSwitcher`/`CommandPaletteContainer` (registers built-in commands), `RealtimeProvider` (SSE routing), `HoverPreview`, `ContextMenu`.
- Content: `TabContent.tsx` (orchestrator: `EditMode` CM6, `ViewMode` reading view, canvas, bases, binary, plugin views, special `__…` tabs), `diagram-renderer.ts` (Mermaid via Pele), `MathRenderer` (KaTeX lazy), `BinaryViewer`.
- `file-explorer/` + `FileExplorer.tsx` (multi-vault tree; `explorer-name-filter.ts` + `ExplorerFilterInput.tsx` = search filter), `toast-queue.ts` (notice ordering), `SearchPanel`, `TrashView`, `VersionBrowser`, `TemplateSelector`, `DropZone`.
- `panes/` (split-pane rendering, `findPaneInDirection`), `side-panel/` (shared left/right panel shell, layout only), `context-panel/` (Outline/Links/Tags/Properties/Footnotes views; `PropertiesEditor` + `property-controls/`), `sidebar-panel/` (recent files, bookmarks).
- `canvas/` (view, node/edge renderers, minimap, drag/resize hooks), `bases/` (table, cards/kanban, list, toolbar, filter editor, embed, plugin-view host), `calendar/`, `mail/`, `timeline/` (`TimelineDayView`, tab `__timeline::YYYY-MM-DD`), graph (`GraphView.tsx`, graph utils/config).
- `settings/` — unified settings overlay: `ui/` = design-system primitives (`SettingSection`, `SettingRow`, `Button`) that all sections must use; `SettingsPanel/Sidebar/NavList/Content`; one `*Section.tsx` per topic (appearance, keybindings, vault config, editor/files, themes, snippets, keychain, git-sync, mail-import, companion, timeline, security, feature toggles, …). Section registry: `state/settingsRegistry.ts`.
- Pages: `LoginPage`, `ProfilePage`, `SessionsPage`, `MyVaultsPage`, `ChatPage` (+ list/message/input), admin pages (`AdminUsersPage`, `AdminVaultsPage`, `AdminConfigPage`, `AdminAuditPage`, `AdminLogsPage`), `PluginManagementPage`, `McpTokensPage`, `plugin-store/` (community plugin browser).

Assets: `frontend/src/assets/`; spellcheck dictionaries are emitted by a Vite plugin and fetched from `/dictionaries/<lang>.{aff,dic}`; `test-setup.ts` = Vitest/Testing Library setup.

## Architectural Patterns

- **Layered backend**: Config → Logger → Vault (data access) → Business → API (controller)
- **Composition root**: All dependencies wired in `backend/src/index.ts` (manual DI, no container)
- **Interface-driven**: Each layer exposes an `I*` interface (IVaultReader, IVaultService, ILogger, etc.)
- **Custom error classes**: Domain errors (VaultNotFoundError, PathTraversalError, etc.) mapped to HTTP status codes in the controller layer
- **Routes → service → store**: Route modules do auth checks + HTTP status mapping only; a service owns business logic; a store owns persistence (e.g. `pluginRoutes.ts` → `PluginService` → `InstalledPluginStore`/`PluginInstaller`). Some smaller modules collapse service+store into one class that implements the service interface directly (`PreferencesStore implements IPreferencesService`, `VaultConfigStore implements IVaultConfigService`) — acceptable when there's no business logic beyond persistence, but don't reach from a route straight into a store when there is.
- **New per-file/per-key JSON persistence → `shared/json-file-store.ts`**: Use `JsonFileStore<T>` for a single fixed file, `KeyedJsonFileStore<T>` for one file per key (userId/vaultId/tokenId/...). Both wrap the atomic temp→rename write and serialize read-modify-write via `AsyncMutex`/`KeyedMutex` — don't hand-roll another copy of this pattern. If a critical section spans more than one file's read-modify-write (e.g. a filesystem move plus an index update, as in `TrashService`), wrap the whole operation in `shared/async-mutex.ts`'s `KeyedMutex` directly instead.
- **Frontend state**: Single reducer with discriminated union actions, async action creators that call ApiClient then dispatch. Multi-vault trees cached in `vaultTrees: Record<string, DirectoryTree | null>` with lazy-loading on vault expand.
- **Co-located tests**: Test files sit next to their source files (`*.test.ts` / `*.test.tsx`)
- **AppContent decomposition**: Non-rendering effect groups (global keyboard shortcuts, workspace-restore lifecycle) live in dedicated `hooks/use*.ts` files rather than growing inline in `App.tsx` — see `useGlobalShortcuts.ts`, `useWorkspaceRestore.ts`.
- **Obsidian parity**: `.obsidian/*.json` in the vault is the single source of truth for settings Obsidian also has (no per-user copy); unknown keys are preserved on write.

## API Routes

All routes are prefixed with `/api/v1`. Every route module lives in `src/api/`; the public reference is in README.md,
access levels per route in `docs/VAULT-ROUTE-AUTHORIZATION.md`.

Conventions that hold across all of them:

- Route modules do auth checks + HTTP status mapping only — business logic belongs in a service.
- Every module validates its input with Zod before calling into business logic.
- Error responses are uniformly `{ code, message, timestamp }`.
- `/events` (SSE) and `/mcp` are intercepted in `createHttpServer` before Hono sees them —
  `@hono/node-server` finalizes the response after the handler returns and would break the stream.
- Optional `linkIndexHook` on the routes that mutate files (vault, trash, MCP tools, mail import) keeps the
  link index in sync, so Graph/Tags never show entries for files that changed behind their back.
- Public (no session/CSRF) paths are explicit allowlists in `auth/middleware.ts` (`isPublicAuthPath`, `isPublicSharePath`).
- Routes that change vault files outside the file API publish `vault:change` via `publishVaultChange()`.

## Data Storage

Vaults are stored on disk under `backend/data/vaults/<vaultId>/`. The vault registry (`data/vaults.json`) maps vault IDs to names and storage paths. No database — all persistence is filesystem-based.

### Auth & User Data

```
data/
├── users/
│   ├── _index.json           — Username → userId mapping (fast lookup)
│   └── <userId>.json         — Individual user records (one file per user)
├── sessions/
│   └── <sessionId>.json      — Individual session records (one file per session)
├── shares.json               — Vault share entries (all shares in one file)
└── audit/
    └── YYYY-MM-DD.jsonl      — Append-only audit log (one file per day, JSONL format)
```

- **Users**: One JSON file per user, atomic writes (temp → rename). Index file for username lookups.
- **Sessions**: One JSON file per session. In-memory `Map<token, sessionId>` for fast validation, filesystem as source of truth.
- **Shares**: Single JSON file with all vault share entries. Atomic writes.
- **Audit**: Append-only JSONL files rotated daily. Never overwritten or deleted.

### Chat Data

```
data/chat/
├── conversations/
│   ├── _index.json           — Conversation index (fast lookup)
│   └── <conversationId>.json — Individual conversation records
├── messages/
│   └── <conversationId>/     — Messages per conversation (paginated JSON files)
└── unread/
    └── <userId>.json         — Per-user unread counts per conversation
```

- **Conversations**: One JSON file per conversation. Index file for listing.
- **Messages**: Stored per conversation in paginated chunks.
- **Unread**: Per-user JSON tracking unread counts per conversation.

### MCP Data

```
data/mcp/
├── tokens/
│   ├── <tokenId>.json        — Individual API token records (hash, userId, name, expiry, status)
│   └── _by-user/
│       └── <userId>.json     — Per-user token ID index (fast listing)
└── oauth/                    — OAuth clients + grants (JSON files)
```

- **Tokens**: One JSON file per API token. SHA-256 hash stored (never raw token). Atomic writes.
- **User Index**: Per-user JSON listing their token IDs. Atomic writes.
- **In-Memory Index**: `Map<tokenHash, tokenId>` loaded at startup for O(1) token validation.

### Plugin Data

Plugins are vault content, stored the way Obsidian stores them:

```
<vault>/.obsidian/
├── community-plugins.json    — ids of the enabled plugins (JSON array, the list Obsidian uses)
└── plugins/<pluginId>/
    ├── manifest.json         — Plugin manifest
    ├── main.js               — Plugin bundle (JavaScript, max 10 MB; ZIP upload capped at 10 MB, max 20 MB extracted)
    ├── styles.css            — Plugin styles (optional)
    └── data.json             — Plugin settings (max 1 MB, preserved across upgrades)
```

What stays on the server, outside the vault (a trust decision of this server, not vault content):

```
data/plugins/
└── <vaultId>/
    └── _registry.json        — Plugin registry (status, permissions, compatibility per plugin)
```

- **Activation**: A plugin runs only while it is `active` in `_registry.json` (approved here) AND listed in `community-plugins.json`. A plugin that merely appears in the vault never starts on its own; disabling it in Obsidian switches it off here.
- **Registry**: One JSON file per vault with all plugin states. Atomic writes.
- **Plugin Files**: Atomic writes (temp → rename). Symlinks leaving the vault are treated as absent.
- **Settings**: Preserved across version upgrades (savePlugin only touches manifest/bundle/styles).
- **Vault Deletion Hook**: `deleteAllForVault(vaultId)` removes the server-side `data/plugins/<vaultId>/` directory only; the plugins in the vault go with the vault.

### Other server-side data

```
data/
├── account/settings.json              — SMTP, mail base URL, shared passkey rpId (SMTP password in module-secrets)
├── module-secrets/<vaultId>/<moduleId>/secrets.json — encrypted credentials (git-sync, mail-import, calendar, keychain, timeline)
├── calendar/accounts/<userId>.json, calendar/oauth-apps/<userId>.json
├── timeline/config/<userId>.json — per user (target vault, folder, geocoder; Google key under module-secrets/<userId>/timeline/)
├── mail-import/{config,status,imported,oauth-apps}/<userId>.json — per user (secrets under module-secrets/<userId>/mail-import/)
├── theme-store-cache.json             — persisted community theme catalog
└── features.json                      — runtime feature-toggle overrides
```

### Vault Internal Data (per vault directory)

```
data/vaults/<vaultId>/
├── .slatebase/
│   ├── config.json           — Per-vault configuration (uniqueNoteDirectory, activityRetentionDays, …)
│   ├── property-types.json   — Per-vault property type OPTIONS only (allowedValues, dateFormat; no Obsidian equivalent). The types live in `.obsidian/types.json`
│   ├── link-index.json       — Persistent link index (v2: forwardLinks, tags, properties)
│   ├── spellcheck-words.json — Personal spellcheck words (sorted, max 5000)
│   ├── owntracks/YYYY-MM-DD.jsonl -- OwnTracks raw points (settings are per user: `owntracks/config/<userId>.json`)
│   ├── timeline-places.json — Timeline geocoder cache (settings are per user: `timeline/config/<userId>.json`)
│   ├── activity/YYYY-MM-DD.jsonl — Activity events (per day)
│   ├── trash/
│   │   ├── _index.json       — Trash index (entries with id, originalPath, deletedAt, isDirectory)
│   │   └── <entryId>/        — Moved file/folder per trash entry
│   │       └── <originalName> — The actual file/folder content
│   └── versions/
│       └── <relativePath>/   — Version directory per file (mirrors file path structure)
│           ├── 20240120T143000123.md  — Version snapshot (YYYYMMDDTHHmmssSSS UTC timestamp)
│           └── ...
└── Templates/                — Template directory (configurable via `.obsidian/templates.json`, default: "Templates")
    ├── daily.md              — Daily note template (optional)
    └── meeting.md            — Other templates (any .md file)
```

- **`.slatebase/` directory**: All Slatebase-internal data lives here (analogous to `.obsidian/` for Obsidian). Hidden from user tree (dot-prefix rule).
- **Trash**: Soft-deleted files moved to `.slatebase/trash/<id>/`. Atomic index updates (temp → rename). Configurable retention (0–365 days, default 30).
- **Versions**: Previous file content saved before each write. Configurable max per file (0–100, default 20). Timestamp format: `YYYYMMDDTHHmmssSSS` (UTC).
- **Link-Index**: Derived index rebuilt from vault content.
- **Templates**: Regular vault directory (visible). `.md` files used for "New from template" feature. Placeholder replacement: `{{date}}`, `{{time}}`, `{{title}}` plus Moment formats `{{date:FORMAT}}`/`{{time:FORMAT}}` (e.g. `{{date:dddd, D. MMMM YYYY}}`; bracket literals `[...]` may contain braces; month/day names English on the server, UI language for "Insert template"). Implementation: `shared-contracts/src/template-placeholders.ts`.
- **Cleanup Job**: Periodic (default 24h interval). Purges expired trash + prunes excess versions (+ activity retention). Per-file error isolation.

### File Visibility Rules (like Obsidian)

- **Dot-prefixed** files and directories (`.obsidian/`, `.slatebase/`, `.hidden-file`) are hidden from the user-visible tree, search, statistics, and link-index. They exist on disk and may be synced.
- **Underscore-prefixed** files and directories (`_drafts/`, `_archive.md`) are treated as normal user content — visible, searchable, indexed, synced (except at vault root due to CouchDB limitation).
