# Slatebase — Project Structure

## Top-Level Layout

```
backend/          — Node.js REST API server
frontend/         — React SPA (Vite)
.kiro/specs/      — Feature specifications and design docs
.kiro/steering/   — Steering rules for AI assistants
```

Test/coverage config lives per package: `backend/vitest.config.ts` and the `test` block in
`frontend/vite.config.ts`. Both pin `include: ['src/**/*.{ts,tsx}']` explicitly and exclude
`dist/**` from test discovery. Thresholds are a regression baseline — rules in `quality.md`.

## Backend (`backend/`)

```
src/
├── index.ts              — Composition root (DI wiring, server startup)
├── version.ts            — getVersion() utility (env → version.json → 'development' fallback)
├── config/index.ts       — Zod-validated config (file + env overlay)
├── logger/index.ts       — Pino logger with ILogger interface
├── logger/log-store.ts  — In-memory log ring buffer for admin log viewing
├── shared/                   — Cross-cutting utilities with no domain of their own; used by most other modules
│   ├── fs-utils.ts           — isNodeError() type guard for Node.js filesystem errors
│   ├── semver.ts             — compareSemver() (re-exported via plugin/index.ts)
│   ├── async-mutex.ts        — AsyncMutex (serializes one path's read-modify-write cycle), KeyedMutex (one AsyncMutex per string key, cached for the store/service's lifetime)
│   ├── json-file-store.ts    — writeJsonFileAtomic() (temp→rename, Windows EPERM/EACCES retry) + readJsonFile(); JsonFileStore<T> (single fixed path) and KeyedJsonFileStore<T> (one path per key, e.g. per user/vault/token) wrap these with an AsyncMutex/KeyedMutex around read-modify-write. Standard pattern for new per-file or per-key JSON persistence — used by feature-toggle-store, preferences-store, vault-config-store, token-store, unread-store.
│   └── sliding-window-rate-limiter.ts — SlidingWindowRateLimiter (generic sliding-window request limiter keyed by string; same algorithm as ChatRateLimiter/McpRateLimiter, generalized for new call sites instead of re-implementing it)
├── vault/
│   ├── index.ts          — VaultReader, VaultManager, path utilities, data models
│   ├── mime.ts           — getContentTypeFromExtension()/getMediaTypeFromExtension(): shared extension→MIME map for raw file responses (REST, with charset) and MCP content blocks (bare media type, base64 payload has no charset of its own)
│   └── registry.ts       — VaultRegistry (persistent vault metadata in vaults.json)
├── business/
│   ├── index.ts          — VaultService (business logic, orchestrates vault operations)
│   ├── validation.ts     — Vault name validation rules
│   └── unique-filename.ts — Unique filename generation (conflict-free renaming)
├── auth/
│   ├── index.ts          — AuthService, SessionStore, interfaces, error classes. Session reads distinguish "provably gone" (ENOENT / parses but fails schema) from a transient read failure (EPERM/EBUSY from antivirus or a synced folder, torn read mid-write) and only deindex the former, so a locked file never kills a valid session. `startCleanup()`/`stopCleanup()` (composition-root lifecycle, not on ISessionStore) sweep expired session files periodically — otherwise abandoned sessions accumulate and slow every `findByUserId()`
│   ├── middleware.ts     — authMiddleware, csrfMiddleware, rateLimitMiddleware
│   ├── ratelimit.ts     — In-memory rate limiter for login attempts (composite key username:ip)
│   ├── session-write-rate-limit.ts — Central per-user limit for session writes (default + autosave bucket + declarative `EXPENSIVE_ROUTE_RULES` table; modes `log-only`/`enforce`/`off` via `SLATEBASE_WRITE_RATE_LIMIT_MODE`)
│   ├── validation.ts    — Zod schemas for login request validation (loginRequestSchema)
│   ├── csrf-secret.ts   — CsrfSecretManager (persistent CSRF secret: env → file → generate)
│   └── sse-ticket-store.ts — SseTicketStore (short-lived one-time tickets for SSE connections)
├── user/
│   ├── index.ts          — UserService, UserRepository, RoleService, interfaces
│   └── validation.ts     — Profile/password validation (Zod schemas)
├── audit/
│   └── index.ts          — AuditService, AuditLogger, interfaces
├── api/
│   ├── index.ts          — VaultController, route modules, error mapping
│   ├── access-check.ts  — Shared vault-access-check helper (session + vault existence + read access in one call)
│   ├── authRoutes.ts     — AuthController + login/logout/session routes
│   ├── userRoutes.ts     — UserController + profile/password routes
│   ├── adminRoutes.ts    — AdminController + user management/config routes
│   ├── chatRoutes.ts     — ChatController + conversation/message routes
│   ├── mcpRoutes.ts      — MCP Streamable HTTP transport endpoint (Bearer token auth)
│   ├── mcpTokenRoutes.ts — MCP token CRUD routes (session auth)
│   ├── mcpWellKnownRoute.ts — .well-known/mcp.json discovery endpoint (public)
│   ├── oauthMetadataRoutes.ts — `/.well-known/oauth-protected-resource` (+ path-suffix variant) and `/.well-known/oauth-authorization-server`; public, CORS-open (see the Origin callback in `index.ts`), 404 while OAuth is unavailable
│   ├── oauthRoutes.ts        — `/api/v1/oauth/register|token|revoke` (called by the MCP client, no session — listed in `isPublicAuthPath`, own per-IP limits, 16 KB body limit) and `authorize/request`, `authorize/decision`, `grants` for the consent page (session + CSRF); the `authorization_endpoint` is the SPA page `/connect`
│   ├── graphRoutes.ts    — Graph API routes (GET graph, GET graph/meta, GET backlinks, GET tags)
│   ├── client-ip.ts     — Centralized client IP extraction with trusted proxy support
│   ├── request-id.ts   — Request-ID middleware (X-Request-Id header, UUID generation)
│   ├── pluginRoutes.ts  — Plugin management CRUD routes (list, install, delete, bundle, styles, settings, registry)
│   ├── snippetRoutes.ts — CSS snippet CRUD routes (list, create, get/put/delete content, registry) — same access-control model as pluginRoutes.ts
│   ├── themeRoutes.ts   — Obsidian theme routes under /vaults/:vaultId/themes (list + active, get/put/delete theme, get/put active); no access checks of its own — the vault-authorization middleware's default applies (GET = read, mutations = write); writes publish `vault:change`
│   ├── featureRoutes.ts — Feature toggle admin + public routes (GET/PUT /admin/features, GET /features)
│   ├── searchRoutes.ts — Search routes (GET /vaults/:vaultId/search, GET /search, POST /vaults/:vaultId/replace)
│   ├── searchRoutes.test.ts — Integration tests for search routes
│   ├── versionRoutes.ts — GET /api/v1/version (public, no auth, returns installed version)
│   ├── vaultShareRoutes.ts — ShareController + share/transfer routes
│   ├── statisticsRoutes.ts — GET /vaults/:vaultId/statistics (vault file/folder/size stats)
│   ├── trashRoutes.ts   — Trash CRUD routes (list, restore, permanent delete)
│   ├── fileVersionRoutes.ts — File version routes (list, get content, restore)
│   ├── templateRoutes.ts — Template routes (list, create from template)
│   ├── uploadRoutes.ts   — File upload routes (multipart, image paste mode)
│   ├── preferencesRoutes.ts — User preferences routes (GET/PUT recent-files, favorites, keybindings; GET/PATCH `ui-settings`, GET/PATCH `vault-settings/:vaultId`). Every write publishes an SSE `preferences:change` event to the user's other sessions, carrying the writer's `X-Client-Id` as `originId` so the originating tab skips its own echo
│   ├── vaultConfigRoutes.ts — Per-vault config routes (GET/PUT /vaults/:vaultId/config — templates dir, daily notes dir, daily note template name, attachments dir)
│   ├── vaultConfigRoutes.test.ts — Integration tests for vault config routes
│   ├── welcomeVaultRoutes.ts — POST /api/v1/welcome-vault (on-demand tutorial vault creation, rate-limited)
│   ├── welcomeVaultRoutes.test.ts — Integration tests for welcome vault route
│   ├── gitSyncRoutes.ts      — Per-vault git-sync routes (remotes CRUD, branch, generate-ssh-key, status, sync-now); feature-gated on `git-sync`
│   ├── appConfigRoutes.ts    — `/vaults/:vaultId/app-config`: GET (read) all fields of `.obsidian/app.json`, PATCH (write) known keys; 409 `APP_CONFIG_INVALID` if the file is not a JSON object; publishes `vault:change` for the file
│   ├── obsidianConfigRoutes.ts — `createObsidianConfigRoutes()`: the shared `GET /` (read) + `PATCH /` (write) factory behind the six `*-config` route files below; Zod schema built from the key table in `shared-contracts` (`obsidian-config/config-schema.ts`), 409 when the file is not valid JSON, every PATCH publishes `vault:change`. No access check of its own — the vault-authorization middleware's method default applies
│   ├── appearanceConfigRoutes.ts — `/vaults/:vaultId/appearance-config`: `.obsidian/appearance.json` (base theme, accent colour, font size, fonts) via the shared factory; `cssTheme`/`enabledCssSnippets` stay with the theme and snippet routes
│   ├── graphConfigRoutes.ts  — `/vaults/:vaultId/graph-config`: `.obsidian/graph.json` via the shared factory
│   ├── bookmarksConfigRoutes.ts — `/vaults/:vaultId/bookmarks-config`: `.obsidian/bookmarks.json` via the shared factory
│   ├── hotkeysConfigRoutes.ts — `/vaults/:vaultId/hotkeys-config`: `.obsidian/hotkeys.json` via the shared factory
│   ├── workspacesConfigRoutes.ts — `/vaults/:vaultId/workspaces-config`: `.obsidian/workspaces.json` via the shared factory
│   ├── keychainRoutes.ts     — Vault keychain routes at `/vaults/:vaultId/keychain` (list IDs = read access; get value, put, delete = write access)
│   ├── calendarRoutes.ts     — `/vaults/:vaultId/calendar/{accounts,calendars,events}` and `calendar-oauth/{start,providers,providers/:provider}` (owner-only exceptions; `providers` = the vault's own OAuth app, never the secret), `/calendar-oauth/complete`; feature-gated on `calendar`
│   ├── mailImportRoutes.ts   — Per-vault IMAP config routes (CRUD, mailbox-tree, status, import-now); feature-gated on `mail-import`
│   ├── timelineRoutes.ts     — Timeline: config (owner writes), Google key (owner, write-only), import (multipart, 50 MB body limit), naming status/start, day read/list, entry add/patch/delete (409 on a stale `etag`), nearby search; feature-gated on `timeline`
│   ├── accountRoutes.ts      — Public `/auth/capabilities`, `/auth/password-reset/{request,confirm}`, `/auth/email/verify`; signed-in `/users/me/security` and `PUT /users/me/email`. The public ones are listed in `isPublicAuthPath` (auth/middleware.ts) and bypass session auth + CSRF
│   ├── passkeyRoutes.ts      — WebAuthn: public `/auth/passkey/login/{options,verify}` (the `Origin` header is the gate, sets the session cookie), signed-in `/auth/passkey/register/*`, `/users/me/passkeys/:id`, admin `DELETE /admin/users/:userId/passkeys`; feature-gated on `passkeys`
│   ├── accountSettingsRoutes.ts — Admin `/admin/account-settings` (SMTP, link base, shared passkey rpId; the SMTP password is write-only) and `/test` mail
│   ├── proxyRoutes.ts    — POST /api/v1/proxy (CORS-free HTTP proxy for plugin requestUrl, SSRF protection, URL allowlist)
│   ├── propertyTypeRoutes.ts — Property-type registry CRUD (GET/PUT /vaults/:vaultId/property-types, PUT /vaults/:vaultId/property-types/:key)
│   ├── propertyTypeRoutes.test.ts — Integration tests for property-type routes
│   ├── propertyRoutes.ts    — Property metadata routes (GET /vaults/:vaultId/properties, GET /properties/:key/values, POST /properties/query)
│   ├── propertyRoutes.test.ts — Integration tests for property metadata routes
│   ├── basesRoutes.ts       — Bases query route (POST /vaults/:vaultId/bases/query — translates a parsed `.base`'s filter/sort/column spec into `LinkIndexService.queryForBase`; feature-gated `bases`, vault auth via shared middleware). A `.base` file itself is a normal vault file read/written through the regular file endpoints — this is the only Bases-specific backend code
│   ├── basesRoutes.test.ts  — Integration tests for the Bases query route
│   ├── activityRoutes.ts    — Activity timeline read route (GET /vaults/:vaultId/activity — cursor-paginated, type/time filters; feature-gated `activity-timeline`, vault auth via shared middleware). Recording happens as a side effect of vault mutations (VaultController, trashRoutes, MCP tool-handlers); this route only reads back what ActivityStore wrote
│   ├── activityRoutes.test.ts — Integration tests for the activity read route
│   ├── pluginStoreRoutes.ts — Community plugin store routes (browse, install, update; per-vault and global mounts); install/update publish `vault:change`
│   ├── themeStoreRoutes.ts  — Community theme store: `createThemeStoreRoutes` at `/api/v1/theme-store` (`GET /themes` catalog, `GET /screenshot`; session only, no vault) and `createVaultThemeStoreRoutes` at `/vaults/:vaultId/theme-store` (`GET /updates` read, `POST /install` write); both behind the `obsidian-theme-store` feature guard
│   ├── spellcheckDictionaryRoutes.ts — Personal spellcheck words: `GET /vaults/:vaultId/spellcheck/words` (read), `POST …/words` and `POST …/words/remove` (write); 409 when `spellcheck-words.json` is unreadable
│   ├── publicShareRoutes.ts — Public share links, feature `public-shares` (default off): `createPublicShareManagementRoutes` (per-vault create/list/preview/update/regenerate/revoke under `/vaults/:vaultId/public-shares`, plus the creator's own `/public-shares`; listing and preview are a write-level exception in the authorization middleware) and `createPublicShareReaderRoutes` at `/api/v1/public/s` (anonymous `GET /:token`, `POST /:token/unlock`, `GET /:token/asset`; no session/CSRF, bypassed in `auth/middleware.ts` via `isPublicSharePath`, own rate limits, 404 for unknown/expired/revoked links)
│   ├── releaseRoutes.ts     — `GET /api/v1/releases`: the last published GitHub releases for the Release Notes modal, served from `release-info/` (session only; 502 `RELEASE_INFO_UNAVAILABLE` when GitHub was never reachable)
│   ├── transcriptionRoutes.ts — `POST /vaults/:vaultId/transcribe` (multipart audio → text via the Whisper backend; write access, per-user rate limit); feature-gated on `voice-transcription`
│   ├── healthRoutes.ts      — `GET /healthz` (liveness) and `GET /readyz` (readiness: session index and vault registry loaded); mounted at the app root, outside `/api/v1/*`, so no auth
│   ├── vaultChangeEvents.ts — `publishVaultChange()` helper for routes that change vault files outside the file API (plugins; excludes the writer, best-effort) + the `.obsidian` paths plugin events use
│   └── sseRoutes.ts      — GET /events (SSE stream)
├── chat/
│   ├── types.ts          — Chat data models (Conversation, Message, etc.)
│   ├── errors.ts         — Chat-specific error classes
│   ├── validation.ts     — Zod schemas for chat input validation
│   ├── index.ts          — ChatService (business logic)
│   ├── conversation-store.ts — ConversationStore (filesystem persistence)
│   ├── message-store.ts  — MessageStore (filesystem persistence)
│   ├── unread-store.ts   — UnreadStore (per-user unread counts; persisted via shared `KeyedJsonFileStore`, keyed by userId)
│   ├── rate-limiter.ts   — ChatRateLimiter (in-memory)
│   └── chat-service.ts   — ChatService orchestration
├── mcp/
│   ├── index.ts          — Barrel export for MCP module
│   ├── types.ts          — MCP data models (TokenRecord, ApiTokenInfo, McpTokenContext, etc.)
│   ├── config.ts         — McpConfig interface + loadMcpConfig() from env/config
│   ├── errors.ts         — MCP-specific error classes (McpAuthenticationError, TokenLimitError, etc.)
│   ├── error-codes.ts    — Shared JSON-RPC-style error codes (ACCESS_DENIED, NOT_FOUND, BINARY_FILE, etc.)
│   ├── validation.ts     — Zod schemas for token creation + tool parameters
│   ├── token-store.ts    — TokenStore (filesystem persistence, in-memory hash index; per-token records and the per-user token-ID index are each a `KeyedJsonFileStore`, so the user-index update can't race and drop a tokenId — which would make it un-revocable via "revoke all")
│   ├── token-service.ts  — McpTokenService (token lifecycle: create, validate, revoke, list)
│   ├── rate-limiter.ts   — McpRateLimiter (sliding window per token)
│   ├── handlers.ts       — McpHandlers (MCP resource handlers: list, read); binary files return a base64 `blob` + real media type (via `vault/mime.ts`) instead of `text`
│   ├── tool-handlers.ts  — MCP tool handlers (list_vaults, get_vault_structure, search_vault, read_file, write_file, create_directory, delete_file, move_file, rename_file, plus `query_base` from `query-base-tool.ts` when `ToolHandlerDeps.linkIndexResolver` is wired). `move_file`/`rename_file` run Link-Migration too via the optional `ToolHandlerDeps.migrateLinks` (wired to the same `LinkMigrationService` as the REST API in the composition root) — snapshots the pre-move tree, rewrites wikilinks elsewhere in the vault pointing at the old path, reports partial failures as `linkMigrationWarnings`. `read_file`/`write_file` support binary content via `encoding: 'base64'` (image/audio/resource content blocks by media type, `search_vault` skips binary files); size limit is `mcp.maxFileSize` (16 MB default), separate from and higher than the editor's `maxFileSize` (5 MB) since attachments run larger than notes. `write_file`/`delete_file`/`move_file`/`rename_file` also keep the link index in sync via the optional `ToolHandlerDeps.linkIndexHook` (same hook shape as the REST `VaultController`)
│   ├── regex-engine.ts   — Installs RE2 (`re2` native addon, static import: no addon → no start) as the `.base` regex engine via `setRegexFactory` (shared-contracts); a JS-valid pattern RE2 rejects (lookaround, backreference) becomes `UnsupportedRegexError`. Imported by `query-base-tool.ts` (ReDoS fix M4)
│   ├── binary-files.test.ts — Unit tests for MCP binary read/write (base64 encode/decode, media-type dispatch)
│   ├── tool-handlers-link-index.test.ts — Unit tests for the MCP tool handlers' linkIndexHook wiring
│   ├── tool-handlers-link-migration.test.ts — Unit tests for move_file/rename_file Link-Migration wiring
│   └── server-factory.ts — McpServerFactory (creates configured McpServer instance)
├── oauth/                    — OAuth authorization server for the MCP endpoint (toggle `mcp-oauth`). Spec: `.kiro/specs/mcp-oauth/`.
│   ├── types.ts              — OAuthClient, OAuthGrant (one per user+app, stable across token renewals), scopes `mcp:read`/`mcp:write`
│   ├── errors.ts             — OAuthError (RFC 6749 code + HTTP status)
│   ├── validation.ts         — isAllowedRedirectUri/redirectUriMatches (exact match, https or http loopback, loopback port may differ), scope parsing, PKCE S256 check, Zod bodies
│   ├── issuer.ts             — resolveOAuthIssuer (admin setting, must be an allowed secure origin, never from a header), buildOAuthUrls, createOAuthAvailability (the one definition of "OAuth is usable")
│   ├── oauth-store.ts        — OAuthStore: clients + grants as JSON files (`data/mcp/oauth/`), full copy in memory, token-hash index (current and rotated-out refresh hashes); an unreadable file is skipped, never treated as revoked
│   ├── code-store.ts         — AuthorizationCodeStore: in-memory, single-use, 60 s; remembers redeemed codes to revoke the grant on a second redemption
│   └── oauth-service.ts      — OAuthService: registerClient (same name+URIs returns the existing client), describeAuthorization (fatal vs redirectable errors), decide, exchangeCode, refresh (rotation under a per-grant lock, 10 s retry grace, replay revokes), revoke, validateAccessToken (`tokenId` = grantId), cleanup
├── search/
│   ├── index.ts              — Barrel export for search module
│   ├── types.ts              — ISearchService, IReplaceService, SearchResponse, SearchHit, etc.
│   ├── errors.ts             — SearchQueryValidationError, RegexValidationError, RegexTooLongError, SearchTimeoutError, ReplaceValidationError, FileChangedError
│   ├── validation.ts         — Zod schemas (searchQuerySchema, multiVaultSearchSchema, replaceBodySchema)
│   ├── regex-safety.ts       — MAX_REGEX_LENGTH + validateRegexPattern() (length check, syntax check, nested-quantifier ReDoS heuristic) — throws RegexTooLongError/RegexValidationError, shared by search and replace
│   ├── regex-safety.test.ts  — Unit tests for regex-safety
│   ├── search-service.ts     — SearchService (linear file iteration, plain-text + regex, context lines, multi-vault)
│   ├── search-service.test.ts — Unit tests for SearchService
│   ├── replace-service.ts    — ReplaceService (atomic write, max 100 files, partial failure)
│   ├── replace-service.test.ts — Unit tests for ReplaceService
│   ├── query-parser.ts       — parseSearchQuery() (extracts path:/file:/tag:/property: operators + negation from query string, returns ParsedQuery with operators + freeText)
│   ├── query-parser.test.ts  — Unit tests for query parser
│   ├── glob-match.ts         — globMatch() (minimal glob matching for path: operator — *, **, ?, case-insensitive, no external dependency)
│   └── glob-match.test.ts    — Unit tests for glob-match
├── link-index/
│   ├── index.ts              — Barrel export for link-index module
│   ├── types.ts              — ILinkIndex interface, GraphData, GraphNode, GraphEdge, GraphQueryOptions, GraphMeta, ParsedWikilink, PropertyFilter, PropertyFilterOperator
│   ├── wikilink-parser.ts    — Backend extractWikilinks() (code-block-aware, all formats)
│   ├── wikilink-parser.test.ts — Unit tests for parser
│   ├── tag-extractor.ts      — extractTags() (code-block-aware, nested tags, dedup)
│   ├── tag-extractor.test.ts — Unit tests for tag extractor
│   ├── property-extractor.ts — extractProperties() (YAML frontmatter, regex-based, CRLF-normalized)
│   ├── property-extractor.test.ts — Unit tests for property extractor
│   ├── canvas-parser.ts      — Canvas link extraction (extracts wikilinks from .canvas JSON files)
│   ├── canvas-parser.test.ts — Unit tests for canvas link extraction
│   ├── link-index-service.ts — LinkIndexService (rebuild, incremental updates, JSON v2 persistence, tags, properties, getGraph with options, getGraphMeta, getFilesByProperty, getPropertyKeys, getPropertyValues, queryByProperties), extractFrontmatterTags (Obsidian-compatible frontmatter tag extraction). `removeFile()`/`renameDirectory()` take folder paths, so a folder delete/move prunes every file inside it. `rebuild()` runs `pruneMissingFiles()` on load — the index is loaded verbatim and nothing else re-checks disk state, so entries for files gone from disk are dropped once at startup
│   ├── link-index-service.test.ts — Unit tests for LinkIndexService v2
│   ├── property-value-index.test.ts — Unit tests for inverse property-value-index and query methods
│   ├── link-match-resolver.ts — resolveWikilinkTargetOnTree() — backend port of frontend/src/plugins/link-resolver.ts (same-folder → shortest-path → alphabetical disambiguation against a DirectoryTree). Needed because LinkIndexService.getBacklinks() only matches literal normalized paths and misses bare-name wikilinks (`[[Note]]`) to subfolder files
│   ├── link-match-resolver.test.ts — Unit tests for the resolver (mirrors frontend link-resolver.test.ts fixtures)
│   ├── link-migration-service.ts — LinkMigrationService.migrateLinks() (rewrites wikilinks vault-wide after a rename/move — candidates via getBacklinks() ∪ filename search, resolved against the pre-move DirectoryTree, written via IVaultService.saveFile), computeAffectedFilePairs() (file vs. folder move → {oldPath,newPath} pairs), rewriteWikilinksInContent()
│   └── link-migration-service.test.ts — Unit tests for LinkMigrationService and its pure helpers
├── spellcheck-dictionary/        — Per-vault personal spellcheck words (`.slatebase/spellcheck-words.json`, sorted `{ words }`, one word per line so Git merges line by line; exempt in the Git Sync `.gitignore` block). Cap 5000 words. `SpellcheckDictionaryStore` refuses to write over a file that is not valid JSON (unresolved merge) — `SpellcheckDictionaryUnreadableError` → 409. Routes: `api/spellcheckDictionaryRoutes.ts` (GET read; POST write via the default level of the vault authorization middleware; removal is a POST with the word in the body). The file is never cut to the cap on read; adds are refused past it, no-op adds/removes do not write, and a file that is not a `{ words }` list is never overwritten (check runs inside the store's mutex)
├── property-type/                — Per-vault property type definitions for frontmatter keys.
│   ├── index.ts              — Barrel export for property-type module
│   ├── types.ts              — IPropertyTypeService, PropertyType, PropertyTypeEntry, PropertyTypeRegistry, RESERVED_PROPERTY_KEYS
│   ├── validation.ts         — Zod schemas (propertyTypeSchema, propertyTypeEntrySchema, propertyTypeRegistrySchema)
│   ├── property-type-store.ts — PropertyTypeStore (KeyedJsonFileStore in .slatebase/property-types.json, max 200 entries, reserved key enforcement for tags/aliases)
│   └── property-type-store.test.ts — Unit tests for PropertyTypeStore
├── plugin/                   — Installed-plugin management (per vault). Not to be confused with `plugin-store/` (the marketplace).
│   ├── index.ts              — Barrel export for plugin module
│   ├── types.ts              — IInstalledPluginStore, PluginManifest, PluginFiles, PluginRegistryData interfaces
│   ├── errors.ts             — PluginNotFoundError, PluginFileTooLargeError, PluginSettingsTooLargeError
│   ├── validation.ts         — Zod schemas (pluginManifestSchema, pluginRegistrySchema)
│   ├── installed-plugin-store.ts — InstalledPluginStore (plugin files + `data.json` in the vault at `.obsidian/plugins/<id>/`, enabled ids in `.obsidian/community-plugins.json`; the registry stays under `data/plugins/<vaultId>/`; symlinks leaving the vault are treated as absent; takes a vault-path resolver; atomic writes); `loadManifest` normalizes `manifest.id` to the directory name, since every other lookup is keyed by that and a manifest's self-declared id is upstream-controlled and can drift. The atomic write retries on EPERM/EACCES (Windows file locking from OneDrive sync or antivirus), then unlinks and retries, then falls back to a direct write — a transient lock must never surface as a lost write
│   ├── installed-plugin-store.test.ts — Unit tests for InstalledPluginStore
│   ├── plugin-installer.ts   — PluginInstaller (ZIP extraction, manifest validation, bundle integrity, version comparison)
│   ├── plugin-installer.test.ts — Unit tests for PluginInstaller
│   ├── plugin-service.ts     — PluginService (routes→service→store layer wrapping InstalledPluginStore + PluginInstaller; mirrors activation into the vault's `community-plugins.json`: a plugin counts as active only while approved in the registry AND listed there); `saveSettings()` publishes a `plugin-settings:change` broadcast so other tabs/devices reload instead of drifting
│   └── plugin-service.test.ts — Unit tests for PluginService
├── plugin-store/             — Community plugin marketplace (browse/install/update from GitHub releases). Distinct from `plugin/` (installed plugins).
│   ├── index.ts              — Barrel export for plugin-store module
│   ├── types.ts              — IPluginStoreConfig, CommunityPluginEntry, RemotePluginManifest, UpdateCheckResult, etc.
│   ├── errors.ts             — GitHubRateLimitError, GitHubFetchError, AssetTooLargeError, DesktopOnlyPluginError, PluginNotInStoreError, UpstreamError
│   ├── validation.ts         — Zod schemas (communityPluginEntrySchema, storeInstallSchema)
│   ├── github-client.ts      — GitHubClient (fetches community plugin list/releases + `community-plugin-stats.json` (Obsidian's pre-aggregated downloads/last-updated feed — one CDN request instead of one rate-limited API call per plugin); domain allowlist re-validated on every redirect hop, size limits)
│   ├── plugin-store-cache.ts — PluginStoreCache (in-memory TTL cache for plugin list/manifests/update results)
│   ├── plugin-store-service.ts — PluginStoreService (browse/install/update orchestration; installs via the shared `plugin/` InstalledPluginStore)
│   └── update-checker.ts     — UpdateChecker (periodic update check, default 24h interval, persists last-check timestamp)
├── snippets/                 — User CSS snippets. Vault content, not Slatebase data: `<vault>/.obsidian/snippets/<id>.css`; the enabled ones are `enabledCssSnippets` in `<vault>/.obsidian/appearance.json` (shared lock in `shared/appearance-file.ts`). Symlinks are never followed.
│   ├── index.ts              — Barrel export for snippets module
│   ├── types.ts              — ISnippetStore, SnippetMeta, SnippetRegistryData interfaces
│   ├── errors.ts             — SnippetNotFoundError, SnippetTooLargeError, InvalidSnippetFilenameError
│   ├── validation.ts         — Zod schemas + `SNIPPET_FILENAME_PATTERN` (Obsidian-style names: spaces and dots allowed; no `/ \ % : * ? " < > |`, no leading dot), `MAX_SNIPPET_SIZE` (512 KB)
│   ├── snippet-store.ts      — SnippetStore (atomic writes into the vault; takes the vault path, not the vault id)
│   └── snippet-store.test.ts — Unit tests for SnippetStore
├── themes/                   — Obsidian themes. Vault content, not Slatebase data: `<vault>/.obsidian/themes/<id>/{theme.css,manifest.json}`; the active theme is `cssTheme` in `<vault>/.obsidian/appearance.json`. Symlinks are never followed.
├── theme-store/              — Community theme marketplace (browse/install/update from the Obsidian catalog `community-css-themes.json`). Fetches only from `raw.githubusercontent.com` and the download statistics `releases.obsidian.md/stats/theme` (merged into the catalog as `downloads`; optional, never blocks it) via `shared/guarded-fetch.ts` (host allowlist re-checked on every redirect, streaming size limit, no credentials, never the GitHub token). Installs through `ThemeService.saveTheme`; installed themes are matched to catalog entries by `manifest.name`. Catalog warmed at startup (not awaited) and persisted to `data/theme-store-cache.json`. Behind the `obsidian-theme-store` feature toggle.
│   ├── index.ts              — Barrel export for themes module
│   ├── types.ts              — IThemeService, ThemeManifest, ThemeManifestInput, ThemeMeta
│   ├── errors.ts             — ThemeNotFoundError, ThemeTooLargeError, InvalidThemeIdError, AppearanceFileInvalidError
│   ├── validation.ts         — Zod schemas, `isValidThemeId`, `MAX_THEME_CSS_SIZE` (6 MB), `normalizeManifest`, `extractExternalHosts`
│   ├── theme-service.ts      — ThemeService (read/write via `validateFilePath`, atomic writes with retries, `appearance.json` read-modify-write under a mutex that preserves foreign fields and never overwrites an invalid file)
│   └── theme-service.test.ts — Unit tests for ThemeService and the validation helpers
├── feature-toggle/
│   ├── index.ts              — Barrel export for feature-toggle module
│   ├── types.ts              — IFeatureToggleService, IFeatureRegistry, FeatureToggleDefinition, FeatureToggleState, etc.
│   ├── errors.ts             — FeatureNotFoundError, FeatureAlreadyRegisteredError, InvalidFeatureNameError
│   ├── feature-registry.ts   — FeatureRegistry (declarative registration with validation)
│   ├── feature-toggle-service.ts — FeatureToggleService (in-memory state, env-var overlay, onChange listeners)
│   ├── feature-toggle-store.ts — FeatureToggleStore (persists runtime overrides to `features.json` via shared `JsonFileStore`)
│   └── middleware.ts         — createFeatureGuard() factory (Hono middleware, 403 on disabled features)
├── realtime/
│   ├── index.ts              — Barrel export for realtime module
│   ├── types.ts              — SseEvent, SseEventType, ConnectionEntry, EventTarget, PublishOptions, ReplayBufferEntry
│   ├── errors.ts             — ConnectionLimitError
│   ├── connection-manager.ts — ConnectionManager (per-user connections, broadcast, drain, limits)
│   ├── event-bus.ts          — EventBus (publish with targeting, rate limiting, replay buffer)
│   ├── event-replay-buffer.ts — EventReplayBuffer (per-user circular buffer with TTL eviction)
│   ├── rate-limiter.ts       — Per-user per-event-type sliding window rate limiter for SSE events
│   └── presence-service.ts   — PresenceService (online/offline tracking, heartbeat, visibility)
├── trash/
│   ├── index.ts              — Barrel export for trash module
│   ├── types.ts              — ITrashService, TrashEntry, TrashIndex interfaces
│   ├── errors.ts             — TrashNotFoundError, TrashRestoreError
│   └── trash-service.ts      — TrashService (soft-delete, restore, purgeExpired, atomic index; each op runs inside a per-vault `KeyedMutex` lock — keeps the periodic cleanup job's `purgeExpired` from interleaving with a concurrent restore/delete on the same vault)
├── version/
│   ├── index.ts              — Barrel export for version module
│   ├── types.ts              — IVersionService, VersionEntry, VersionList interfaces
│   ├── errors.ts             — VersionNotFoundError, VersionLimitError
│   └── version-service.ts    — VersionService (createVersion, listVersions, restoreVersion, pruneVersions, moveVersions)
├── template/
│   ├── index.ts              — Barrel export for template module
│   ├── types.ts              — ITemplateService, TemplateInfo interfaces
│   ├── errors.ts             — TemplateNotFoundError, TemplateConflictError
│   └── template-service.ts   — TemplateService (listTemplates, createFromTemplate, placeholder replacement)
├── statistics/
│   ├── index.ts              — Barrel export for statistics module
│   ├── types.ts              — IVaultStatisticsService, VaultStatistics interfaces
│   ├── statistics-service.ts — VaultStatisticsService (recursive scan, in-memory cache, 5s timeout)
│   └── format-size.ts         — formatSize(): bytes → human-readable string (largest applicable unit, max 2 decimals)
├── cleanup/
│   ├── index.ts              — Barrel export for cleanup module
│   ├── types.ts              — ICleanupJob, CleanupConfig interfaces
│   └── cleanup-job.ts        — CleanupJob (periodic trash purge + version prune + activity purge, per-file error isolation). Activity purge is per-vault (`activityRetentionDays` from vault-config) and only wired when the `activity-timeline` feature is on
├── activity/                 — Per-vault activity event log for the Activity Timeline (feature toggle `activity-timeline`, cold/default-off). Append-only JSONL under `.slatebase/activity/YYYY-MM-DD.jsonl`, modeled on the audit logger but per-vault (visibility + retention are vault-bound).
│   ├── index.ts              — Barrel export for activity module
│   ├── types.ts              — IActivityService, ActivityEvent, ActivityEventType, ActivityQuery, ActivityPage
│   ├── activity-store.ts     — ActivityStore (implements IActivityService directly, no separate service layer — like PreferencesStore). `record()` applies the 60-s trailing coalescing window for `note.edited` (frozen decision D1: one typing session = one event, `lastModified` advanced in place via temp→rename rewrite); `note.moved` is one event with old+new path (D3); `.slatebase/` dot-paths are never recorded (R1.5); recording is fire-and-forget (never fails the triggering write). `query()` is cursor-paginated newest-first with type/time filters; `purgeExpired()` drops day-files past retention (D2). Per-vault `KeyedMutex`
│   └── activity-store.test.ts — Unit tests (coalescing window, filters, pagination, purge, hidden-path exclusion, swallowed write failure)
├── preferences/
│   ├── index.ts              — Barrel export for preferences module
│   ├── types.ts              — IPreferencesService, UserPreferences, RecentFileEntry, FavoriteEntry (now a discriminated-by-`type` bookmark: file/heading/block/search, with `id`/`order`/`label` — see lessons-learned.md), KeybindingEntry, UserUiSettings (account-wide: status bar, toolbar, explorer follow-active-file) + UserVaultSettings (per user *and* vault: line numbers, readable line length, spellcheck, zoom, graph/panel-layout blobs — shape owned by the client, stored as opaque JSON). `*Patch` variants spell out `| undefined` on every optional field (not just `?:`) so a Zod-parsed request body satisfies `exactOptionalPropertyTypes: true` without a cast
│   ├── validation.ts         — Zod schemas (saveRecentFilesSchema, saveFavoritesSchema, saveKeybindingsSchema, saveUiSettingsSchema, saveVaultSettingsSchema — every field optional, so one control's save can't clobber another's); vault-settings blobs (graph/panel layouts) validated for size/type only, not shape — duplicating the client's schema server-side would mean every new panel field needs a backend change too
│   └── preferences-store.ts  — PreferencesStore (per-user JSON file via shared `KeyedJsonFileStore`; recent-files/favorites/keybindings/uiSettings/vaultSettings updates go through `mutate()` so concurrent saves can't lose each other's field); `vaultSettings` is a per-vault map, `deleteVaultSettings()` prunes a vault's entry across every affected user's file on vault deletion (wired from `business/index.ts`)
├── vault-config/
│   ├── index.ts              — Barrel export for vault-config module
│   ├── types.ts              — IVaultConfigService, VaultConfig (templatesDirectory, dailyNotesDirectory, dailyNoteTemplateName, attachmentsDirectory — empty means „same folder as the edited note", Slatebase's long-standing default, so an unconfigured vault behaves unchanged)
│   ├── validation.ts         — Zod schema (updateVaultConfigSchema)
│   └── vault-config-store.ts — VaultConfigStore: template folder, daily-note folder and daily-note template come from / go to the vault's `.obsidian/templates.json` and `daily-notes.json` (via `NoteConfigService`; `dailyNoteTemplate` is a vault path with `.md`, `dailyNoteFormat` is read-only); `uniqueNoteDirectory` and `activityRetentionDays` stay in `.slatebase/config.json` (per-vault via shared `KeyedJsonFileStore`; `saveConfig` merges through `mutate()` so concurrent partial updates are not lost). An invalid Obsidian file refuses the save before anything else is written
├── shared-secrets/            — Encrypted at-rest credential storage shared by git-sync, mail-import and the vault keychain, keyed by (vaultId, moduleId, entryId) so backend modules don't each reinvent it.
│   ├── index.ts               — Barrel export for shared-secrets module
│   ├── secret-key-manager.ts  — ModuleSecretKeyManager (AES-256 key: env → file → generate, HKDF-SHA256; same pattern as CsrfSecretManager)
│   └── secret-store.ts        — ModuleSecretStore (`data/module-secrets/<vaultId>/<moduleId>/secrets.json`, each value AES-256-GCM encrypted individually; `listSecrets()` returns IDs only, `deleteAll()` drops a module's file, `setSecret(..., maxEntries)` enforces an entry limit inside the write lock)
├── keychain/                  — Vault keychain: named secrets shared by all plugins of a vault (Obsidian's `app.secretStorage`), stored through ModuleSecretStore with `moduleId` `keychain`.
│   ├── index.ts               — Barrel export for keychain module
│   ├── keychain-service.ts    — KeychainService (IDs `[a-z0-9]` with single hyphens, max 128 chars; max 200 entries per vault, 10 KB per value; `deleteAllForVault` on vault deletion)
├── obsidian-config/           — Typed access to JSON config files Obsidian keeps in `<vault>/.obsidian/` (the vault is the single source of truth; no per-user copy of a setting that exists here).
│   ├── index.ts               — Barrel export
│   ├── app-config.ts          — AppConfigService + Zod request schema for `app.json` (newFileLocation, newFileFolderPath, attachmentFolderPath, useMarkdownLinks, newLinkFormat, alwaysUpdateLinks, readableLineLength, defaultViewMode, livePreview, strictLineBreaks, showFrontmatter, foldHeading, foldIndent, spellcheck, showLineNumber; `null` removes a key; unknown keys are kept). Key names come from a real Obsidian file; enum members beyond those it shows are unverified.
│   ├── note-config.ts         — NoteConfigService for `templates.json` (`folder`) and `daily-notes.json` (`folder`, `template` = vault path without `.md`, `format` read-only: Slatebase names daily notes `YYYY-MM-DD.md` and writes that format only when it creates the file). Keys come from real Obsidian files
│   ├── appearance-config.ts   — AppearanceConfigService + request schema for `appearance.json` (base theme, accent colour, font size, fonts; `cssTheme`/`enabledCssSnippets` stay with the theme and snippet services, same lock via `shared/appearance-file.ts`)
│   ├── graph-config.ts        — GraphConfigService for `graph.json` (the graph view's forces and tag switch; everything else Obsidian writes is kept)
│   ├── bookmarks-config.ts    — BookmarksConfigService for `bookmarks.json` (the list is replaced as a whole; groups, folders, URLs and unknown fields are the client's to keep)
│   ├── hotkeys-config.ts      — HotkeysConfigService for `hotkeys.json` (command ID → `{modifiers, key}` list; a PATCH sets, unbinds with `[]` or removes with `null` single commands; ID check keeps `__proto__` out)
│   ├── workspaces-config.ts   — WorkspacesConfigService for `workspaces.json` (`workspaces` name → layout, `active`; a PATCH sets/deletes single layouts, nested merge on a prototype-less copy)
│   ├── config-schema.ts       — configRequestSchema(table): the Zod PATCH schema of a config file, built from its key table in `shared-contracts` (`config-table.ts`)
│   ├── deviation-reporter.ts  — DeviationReporter: logs once per process where a real `.obsidian/` file differs from the tables (unknown key, wrong type, value outside an enum)
├── git-sync/                  — Per-vault git synchronization with external remotes. Feature toggle `git-sync` (cold).
│   ├── index.ts               — Barrel export for git-sync module
│   ├── types.ts               — GitSyncRemoteConfig, GitSyncVaultData, GitSyncRemoteStatus, GitAuthMethod ('https-token' | 'ssh-key'). The branch is vault-level (one working directory = one checkout), each remote has its own URL, credentials and interval
│   ├── errors.ts              — GitSyncRemoteNotFoundError, GitSyncRemoteLimitExceededError, GitCommandFailedError
│   ├── validation.ts          — Zod schemas + `isValidGitSyncRemoteId()`/`isValidGitBranchName()`
│   ├── config-store.ts        — GitSyncConfigStore (per-vault remotes + branch, `KeyedJsonFileStore`; MAX_REMOTES_PER_VAULT)
│   ├── status-store.ts        — GitSyncStatusStore (last run, result, error per remote)
│   ├── git-cli.ts             — GitCli (spawns the system `git`, argument arrays only — never a shell string)
│   ├── ssh-keygen.ts          — SshKeyGenerator (generates a keypair, derives the public half via `ssh-keygen -y` so it can be shown for copying into GitHub as a deploy key)
│   ├── sync-side-effects.ts   — SyncSideEffects: after a merge, reads each touched file's previous content back with `git show <preMergeHead>:<path>` and applies trash (deleted), version (modified), activity event per file (≤ 500, origin `git-sync`) and link-index updates; renames move versions + index; hidden paths skipped; every effect isolated and never fails the sync
│   ├── sync-engine.ts         — GitSyncEngine (pull/rebase/push cycle, conflict detection, credentials read from ModuleSecretStore under GIT_SYNC_SECRET_MODULE_ID)
│   └── git-sync-scheduler.ts  — GitSyncScheduler (per-remote interval timer, lifecycle owned by the composition root)
├── account/                   — Passkeys and mail recovery (toggles `passkeys`, `mail-recovery`, hot, default-on). Spec: `.kiro/specs/passkeys/`.
│   ├── origin.ts              — resolveRelyingParty (Origin header must be in `allowedOrigins`, HTTPS or localhost; rpId = hostname or the admin's shared `passkeyRpId`), validatePasskeyRpId, resolveMailBaseUrl. Never reads Host / X-Forwarded-Host
│   ├── settings-store.ts      — AccountSettingsStore (`data/account/settings.json`: SMTP, mailBaseUrl, passkeyRpId); the SMTP password lives in ModuleSecretStore under vault `_server`, module `account`
│   ├── mail-service.ts        — MailService (nodemailer, per-send transport)
│   ├── mail-tokens.ts         — Single-use tokens (256-bit, stored as SHA-256 on the user record, constant-time compare)
│   ├── account-recovery-service.ts — Address confirmation and password reset by mail (confirmed addresses only, uniform answer, async delivery, per-account/IP limits, ends all sessions)
│   ├── passkey-service.ts     — PasskeyService (@simplewebauthn/server): register with password re-auth, discoverable login, single-use 2-min challenges bound to origin+rpId, counter check, in-memory credentialId→userId index rebuilt at startup
│   └── test-support.ts        — In-memory user repository and a software ES256 authenticator for tests
├── calendar/                  — Read-only calendar accounts and events (feature toggle `calendar`, hot, default-on). Per vault, owner only. Spec: `.kiro/specs/calendar-view/`.
│   ├── types.ts / errors.ts   — CalendarAccount, CalendarInfo, CalendarEvent (all-day = plain dates with exclusive end, timed = RFC 3339), CalendarPartialError; CalendarAuthExpiredError (only `invalid_grant`), CalendarProviderError (message states the reason)
│   ├── providers/             — `ICalendarProvider` (listCalendars, listEvents) and `GoogleCalendarProvider` (Calendar API v3, fixed host, calendar id URL-encoded, https-only links, 4 pages max)
│   ├── account-store.ts       — CalendarAccountStore (`data/calendar/accounts/<vaultId>.json`, KeyedJsonFileStore, max 10 per vault)
│   ├── event-cache.ts         — CalendarCache (2 min TTL, coalesces concurrent loads, failures not cached)
│   ├── calendar-service.ts    — CalendarService: merges events of the picked calendars, one failing account is reported next to the others' data; window ≤ 400 days, ≤ 40 calendars
│   └── oauth/                 — providers.ts (Google endpoints, read-only scope), provider-settings-store.ts (per-vault client id in `data/calendar/oauth-apps/<vaultId>.json`, encrypted secret in module `calendar-oauth`; deleted with the vault), state-store.ts, calendar-oauth-service.ts (same rules as mail OAuth; refresh token in ModuleSecretStore module `calendar`, entry = account id)
├── mail-import/               — IMAP polling that writes unread mails into a vault as Markdown notes. Feature toggle `mail-import` (cold).
│   ├── (mail view) imap-client.ts `listMessages`/`readMessageSource` open the mailbox read-only; `mail-reader.ts` parses a message for display; `credential-resolver.ts` is the one place that turns an account into IMAP credentials (password or OAuth access token); `imported-message-store.ts` remembers imported Message-IDs (cap 20 000); `import-engine.ts` also has `importMessages()` for click-import
│   ├── oauth/                 — `providers.ts` (Google/Microsoft endpoints, scopes, IMAP servers), `provider-settings-store.ts` (per-vault client id in `data/mail-import/oauth-apps/<vaultId>.json`, encrypted secret in module `mail-oauth`; deleted with the vault), `oauth-state-store.ts` (in-memory, single-use state + PKCE verifier), `mail-oauth-service.ts` (start/complete/getAccessToken, refresh under a per-account mutex, `invalid_grant` -> needsReauth)
│   ├── index.ts               — Barrel export for mail-import module
│   ├── types.ts               — MailImportConfig (host/port/secure/username/mailbox/targetFolder/interval), MailImportRunStatus
│   ├── errors.ts              — MailImportConfigNotFoundError, MailImportConfigLimitExceededError, ImapConnectionError
│   ├── validation.ts          — Zod schemas for config CRUD + route params
│   ├── config-store.ts        — MailImportConfigStore (per-vault configs, `KeyedJsonFileStore`; MAX_CONFIGS_PER_VAULT)
│   ├── status-store.ts        — MailImportStatusStore (last run, found/imported counts, error per config)
│   ├── imap-client.ts         — ImapClient (connect, list mailbox tree, fetch unread; password read from ModuleSecretStore under MAIL_IMPORT_SECRET_MODULE_ID)
│   ├── mail-to-markdown.ts    — convertMailToMarkdown() (headers → frontmatter, body → Markdown, attachments extracted)
│   ├── note-writer.ts         — MailNoteWriter (writes the note + attachments atomically via `fs.writeFile`, unique-filename resolution; after each write it fires the optional `recordActivity` hook — `note.created` with `origin='mail-import'`, gated on the activity-timeline feature — AND the always-on `linkIndexHook`, so an imported mail appears in the timeline and the graph. Both hooks are injected in the composition root, mirroring the MCP/trashRoutes side-effect shape)
│   ├── import-engine.ts       — MailImportEngine (one run: fetch → convert → write → mark seen, per-message error isolation)
│   └── mail-import-scheduler.ts — MailImportScheduler (per-config interval timer, lifecycle owned by the composition root)
├── timeline/                 — Google Maps timeline (`Timeline.json`) as one markdown file per day. Feature toggle `timeline` (cold, default on). Spec: `.kiro/specs/timeline/`. The pure code (parse the export, read/write/merge a day, GeoJSON, overview, edit operations) lives in `shared-contracts/src/timeline/` and is shared with the frontend.
│   ├── timeline-service.ts   — TimelineService: `importExport()` (one lock per vault, merge into existing days, overview), settings, background naming of places (`startNaming()`), Google key check. A day file that cannot be read is skipped, a read failure is never "file missing"
│   ├── timeline-edit.ts      — TimelineEditor: read a day as rows, patch/remove/add an entry, nearby search; every change names the file version (`etag`) and is refused with `TimelineConflictError` if it moved
│   ├── geocoder.ts           — IGeocoder: NominatimGeocoder (OpenStreetMap) and GooglePlacesGeocoder (key in a header, no redirects); fixed hosts via `shared/guarded-fetch.ts`; auth/quota errors end a run, transient ones skip one place
│   ├── place-cache.ts        — PlaceCache (`.slatebase/timeline-places.json`, keyed `osm:`/`google:` + coordinates to 4 decimals; an empty name is cached too)
│   ├── secrets.ts            — The Google key in the `ModuleSecretStore` (module `timeline`), deliberately not the vault keychain (plugins can read that)
│   ├── config-store.ts       — TimelineConfigStore (`.slatebase/timeline.json`: targetFolder, geocoder, routes)
│   ├── vault-access.ts       — Read (ENOENT = missing, everything else throws), write via `VaultService.saveFile`, list; symlinks never followed
│   └── validation.ts         — Zod schemas, `checkTargetFolder()`, limits (50 MB, 1000 days)
├── transcription/            — Voice-to-text (dictation) via a self-hosted Whisper HTTP backend. Feature toggle `voice-transcription` (cold, default off). Audio is forwarded to the operator-configured backend and never persisted here.
│   ├── index.ts              — Barrel export for transcription module
│   ├── types.ts              — ITranscriptionService, IWhisperClient, TranscriptionRequest/Result/Config, SUPPORTED_TRANSCRIPTION_LANGUAGES (['de','en'])
│   ├── config.ts             — loadTranscriptionConfig() (backend URL env-only via SLATEBASE_TRANSCRIPTION_BACKEND_URL; timeout/max-audio/languages from the `transcription` server-config section + env)
│   ├── errors.ts             — TranscriptionNotConfiguredError, AudioTooLargeError, TranscriptionTimeoutError, TranscriptionBackendUnavailableError
│   ├── validation.ts         — Zod schemas (transcribeFieldsSchema: language + saveAudio, vaultId param)
│   ├── whisper-client.ts     — WhisperClient (multipart POST to the backend, AbortSignal timeout, lenient text-field parsing; the ONLY file that knows the backend's request/response shape)
│   └── transcription-service.ts — TranscriptionService (isConfigured gate, max-audio enforcement, lazy client via factory; never persists audio)
├── public-share/             — Public share links: let people without an account read a note (with the embeds it pulls in) through an unguessable URL. Feature toggle `public-shares` (cold, default off). The link token is the credential and is shown once; only its hash and a short hint are stored.
│   ├── index.ts              — Barrel export for public-share module
│   ├── types.ts              — PublicShare, create/update inputs, PublicNoteView/PublicAsset, IPublicShareVaultAccess
│   ├── errors.ts             — PublicShareNotFoundError and the other domain errors
│   ├── public-share-store.ts — IPublicShareStore + its file-backed implementation (links, atomic writes)
│   ├── public-share-service.ts — PublicShareService (create/update/regenerate/revoke, token hashing, password and expiry checks, resolves what a link includes)
│   ├── embed-extraction.ts   — Finds the `![[…]]` embeds of a note and extracts heading/block sections; `stripFrontmatter()`
│   ├── embed-resolver.ts     — Resolves embeds against the vault tree (shared wikilink resolution via `link-index/link-match-resolver.ts`), asset allowlist by extension
│   ├── vault-access.ts       — Adapter between the module and `VaultService`: every read validates the path, binary assets additionally pass `assertRealPathInsideVault` (a shared note must not embed a file outside the vault via symlink); `MAX_PUBLIC_ASSET_BYTES` 50 MB
│   └── *.test.ts, test-helpers.ts — Unit tests next to each file
├── release-info/             — Release list for the Release Notes modal (`api/releaseRoutes.ts`)
│   ├── index.ts              — Barrel export for release-info module
│   └── release-info-service.ts — ReleaseInfoService: last 5 releases of the Slatebase repo from the GitHub API via `shared/guarded-fetch.ts`, 2 MB limit, 1 h cache, 5 min backoff after a failure (serves the last known list with `stale: true`)
├── welcome-vault/
│   ├── index.ts              — IWelcomeVaultService, WelcomeVaultService (never-throw, language-aware template copy)
│   └── types.ts              — WelcomeVaultConfig, WelcomeVaultLanguage, OnUserCreatedFn
├── upload/
│   └── errors.ts             — Upload-specific error classes (FileTooLargeError, etc.)
├── import/index.ts       — ImportService (file/folder import logic)
└── integration.test.ts   — Integration tests
config/
└── default.json          — Default server configuration
assets/
└── templates/
    ├── welcome-vault/          — German welcome vault v2 (35+ guides: Grundlagen, Features, Fortgeschritten, Praxis, Vorlagen, Screenshots)
    └── welcome-vault-en/       — English welcome vault v2 (35+ guides: Basics, Features, Advanced, Practice, Templates, Screenshots)
data/
├── vaults.json           — Persistent vault registry
└── vaults/<id>/          — Vault storage directories (one per vault)
```

## Frontend (`frontend/`)

```
src/
├── main.tsx              — React entry point
├── App.tsx               — Root component, 3-panel layout, routing, resize, AppPage type export. An ErrorBoundary wraps PluginProvider: third-party plugin code runs inside it on every vault switch and toggle, and without a boundary a plugin bug unmounts the whole tree and reads as an app crash. `NavigationControls` renders next to `TabBar` in a `.tab-bar-row`; `Breadcrumb` renders above `TabContent` for file tabs (both derived from `tabState.activeTabId`, not props threaded down). Auto-reveal effect and breadcrumb derivation live in `AppContent` itself — `usePluginContext()` cannot be called there, since `<PluginProvider>` is mounted inside `AppContent`'s own JSX output (~line 722), not as an ancestor of it
├── App.css               — Global styles (Design Tokens in index.css)
├── index.css             — CSS Custom Properties (Design Tokens, Dark Mode)
├── types.ts              — Shared TypeScript interfaces (VaultInfo, DirectoryTree, AppState with vaultTrees, etc.)
├── api/index.ts          — ApiClient (IApiClient interface + fetch implementation, includes getVersion()). A 401 (or a CSRF failure, which is indistinguishable from a dead session client-side) triggers a session probe returning `alive`/`dead`/`unknown` — only the server answering 401 counts as `dead`; a 5xx, 429 or rejected fetch is `unknown` and leaves the session intact. Concurrent failures share one in-flight probe, so a burst of requests on page load cannot avalanche into a logout
├── utils/
│   ├── semver.ts         — compareSemver() utility (X.Y.Z comparison, v-prefix stripping)
│   ├── error.ts          — extractErrorMessage(err, fallback) shared utility
│   ├── fileValidation.ts — Filename validation for InlineInput (new file/rename): invalid chars, length
│   ├── pathUtils.ts      — Relative path computation, image/PDF detection, drop target + context-menu viewport clamping
│   ├── fileIcons.tsx     — File extension to icon mapping (@react-symbols/icons for known types, Lucide fallback)
│   ├── fuzzyMatch.ts     — Case- and accent-insensitive subsequence fuzzy match (QuickSwitcher), lower score = better
│   ├── searchFold.ts     — Re-export of `foldForSearch`/`foldQuery`/`toOriginalRange`/`mapFoldedMatches` from `@slatebase/shared-contracts` (`shared-contracts/src/search-fold.ts`, shared with the backend search): accent-insensitive search normalization (Obsidian 1.15: `é`→`e`, `ä`→`a`, `ß`→`ss`, `ł`→`l`, …) with an offset map so highlights land on the original text. Used by Quick Switcher, Command Palette, link suggestions, move dialog, template selector, Bases quick search and the plugin `prepareFuzzySearch`/`prepareSimpleSearch`/`FuzzySuggestModal`. Backend plain-text search, `file:` and the scoped text operators (`line:`, `section:`, …) fold the same way unless case-sensitive; search & replace stays exact
│   ├── internalLink.ts   — Builds the wikilink/embed text for a file dropped from the File Explorer; image/PDF extensions become `![[…]]` embeds, Markdown links drop its `.md` so the target matches what the wikilink resolver looks up
│   ├── pluginIcon.ts     — Single resolution path for plugin icon names (addRibbonIcon, ItemView.getIcon, context-panel tabs): checks the plugin's own `addIcon()` SVGs first, then falls back to the shared Lucide resolver in `plugins/compat/lucide-icons.ts`. Centralized so a new render site cannot skip the custom-icon check
│   ├── frontmatterWriter.ts — YAML frontmatter serialization + editing (locateFrontmatterBlock, serializeFrontmatter, applyFrontmatterChange) — custom line-builder for Obsidian-compatible output, no yaml lib for serialization. `null` writes a bare `key:` (a deliberately blank property survives round-trip); only `undefined` omits the key. Dates serialize via `toISOString()` and stay unquoted when bare (`ISO_DATE_RE`); other strings needing quotes escape `\n`/`\r`/`\t` too, not just backslash/quote — see lessons-learned.md
│   ├── frontmatterWriter.test.ts — Unit tests for frontmatter writer
│   ├── templatePlaceholders.ts — substituteTemplatePlaceholders(): client-side `{{title}}`/`{{date}}`/`{{time}}`/`{{date:FORMAT}}`/`{{time:FORMAT}}` rendering for "Insert template" (`insert-template`, never writes a file, so the server's own substitution in `POST /templates/create` doesn't apply) — a thin wrapper over `renderTemplatePlaceholders` in `shared-contracts/src/template-placeholders.ts`, the same function `TemplateService.replacePlaceholders` calls (Moment formats, single pass, unknown `{{...}}` kept, oversized formats kept literal)
│   ├── templatePlaceholders.test.ts — Unit tests for templatePlaceholders
│   ├── simpleMarkdownToHtml.ts — Regex-based Markdown→HTML for external, untrusted Markdown (plugin READMEs, GitHub release notes) — headings/bold/italic/code/links/images/lists/blockquotes/hr; sanitizes URLs (http(s)/mailto/relative only, others → `#`) and escapes attribute quotes before interpolation. Extracted from PluginDetailPanel.tsx so ReleaseNotesModal.tsx can reuse it
│   ├── simpleMarkdownToHtml.test.ts — Unit tests for simpleMarkdownToHtml
│   ├── imageResize.ts    — `resizeImageToDataUrl()`: centre-crops a picked/pasted image to a square, draws it into a 128×128 `<canvas>`, exports a WebP data URL (PNG fallback) and rejects a result over the backend's ~256 KB avatar-data limit (`ImageResizeError`). Backs the avatar image upload/paste; `imageBlobFromClipboard()` pulls the first image out of a paste event
│   ├── dicebear.ts       — Pure DiceBear URL builder for the avatar gallery: `dicebearUrl(style, seed)` → `https://api.dicebear.com/9.x/<style>/svg?seed=…` (host pinned to match the backend `avatarDicebear` allowlist), a curated `DICEBEAR_STYLES` list and `dicebearSeeds()` for stable per-user seeds. No network — the gallery loads each URL via `<img>`, keeping DiceBear off the fetch/CSP surface
├── account/                  — Frontend of passkeys and mail recovery. accountApi.ts (fetch client for the public and signed-in account endpoints; separate from ApiClient because most calls run before a session exists), passkeyClient.ts (@simplewebauthn/browser wrapper, conditional UI), SecuritySection.tsx (Settings → Security: address + passkeys), AdminAccountSettingsSection.tsx (SMTP, link base, shared rpId; rendered under Server configuration), ResetPasswordPage / VerifyEmailPage (landing pages of mailed links at `/reset-password` and `/verify-email`; token read from the URL fragment and removed from the address bar; App.tsx renders them before the auth gate)
├── oauth/                — MCP OAuth consent flow. `pendingConnect.ts` (captures `/connect?…` before the first render into `sessionStorage`, 10 min, re-parsed on read; same pattern as deep links), `ConnectPage.tsx` (consent: read always, write opt-in and only if requested, follows only the server's http(s) redirect), `ConnectedApps.tsx` ("Connected apps" in the MCP tokens page, hidden while OAuth is unavailable and nothing is connected), `oauthApi.ts`, `safeRedirect.ts`. `AuthGuard` in `App.tsx` renders `ConnectPage` after the login gate while a request is pending
├── canvas/
│   ├── index.ts          — Barrel export (parser, serializer, types)
│   ├── types.ts          — CanvasDocument, CanvasNode (Text/File/Link/Group), CanvasEdge, parse result types
│   ├── parser.ts         — parseCanvas (Zod validation, passthrough unknown fields for forward-compat)
│   ├── serializer.ts     — serializeCanvas (Model→JSON, round-trip compatible)
│   ├── canvasToMarkdown.ts — Linearizes a canvas document into flat Markdown (reading order top-to-bottom/left-to-right, edges dropped); backs `canvas:convert-to-file`
│   ├── canvasToMarkdown.test.ts — Unit tests for canvasToMarkdown
│   └── parser.test.ts    — Unit tests for parser/serializer round-trip
├── deep-link/            — Deep links `/open?vault=<id>&file=<path>[#Heading|#^block]` (spec `.kiro/specs/deep-links/`). `deepLink.ts` (pure: parse/build/validate, `resolveVaultRef`), `pendingDeepLink.ts` (target across the login in `sessionStorage`, 10 min TTL, consumed once, re-validated on read), `captureDeepLink.ts` (reads `/open` at module level in App.tsx and cleans the address bar), `useDeepLink.ts` (hook called in `AppContent` AFTER the vault-switch effect: selects the vault, fetches the file first, opens the tab; every failure shows one generic message), `copyDeepLink.ts` (`workspace:copy-url` and the tab menu's "Link kopieren"), `obsidianUri.ts` (maps an `obsidian://` link, e.g. in a diagram, to `/open?…` or `/obsidian?action=…`). Anchor jumps run through `state/anchorJumpBridge.ts` + `hooks/useAnchorJump.ts`, applied in `TabContent.tsx` (reading view: `utils/scrollToAnchor.ts`; editor: `utils/findAnchorOffset.ts`)
├── bases/                — Frontend-only part of the Bases feature (toggle `bases`, cold/default-off). The REAL-Obsidian-format parser/serializer/types and the expression engine are NOT here any more: they live in `shared-contracts/src/bases/` (see `shared-contracts/README.md`) so the backend MCP `query_base` tool evaluates bases with the exact same code. This directory re-exports them and adds the API round-trip.
│   ├── index.ts          — Barrel: re-exports the shared types/parser/serializer/expression API from `@slatebase/shared-contracts` + `buildQuerySpec`/`runBaseQuery`
│   └── query-engine.ts   — `runBaseQuery(apiClient, vaultId, doc, view)` — fetches candidate rows from the query route, then `filterRows()` (shared) applies doc+view filters CLIENT-SIDE and the view `limit` AFTER filtering (the backend never sees filters or limit)
├── editor/
│   ├── types.ts              — Editor mode types, LivePreviewConfig, EditorMode ('source' | 'live-preview')
│   ├── theme.ts              — CodeMirror theme (Design Tokens mapping, Dark/Light mode)
│   ├── state-store.ts        — Per-tab EditorState persistence (Module-Level Map, cursor/scroll/history)
│   ├── formatting.ts         — Formatting commands (bold, italic, heading, list, link, etc.) — driven by the Command Palette; there is no native formatting toolbar
│   ├── plugin-extensions.ts  — Plugin extension registry (per-plugin Compartment, add/remove/isolate, selection-dispatch after refresh) + active-editor-container tracking (get/setActiveEditorContainerEl, setEditorContainerMountedListener) so MarkdownView.containerEl points at real, attached DOM
│   ├── editor-state-fields.ts — Obsidian-compatible StateFields (editorInfoField, editorLivePreviewField, editorEditorField) + `livePreviewState` (`{ mousedown }`) and the `livePreviewStateTracker` extension that maintains it (document-level mouseup, so a drag ending outside the editor still clears)
│   ├── token-class-node-prop.ts — Singleton NodeProp + Mapping (tokenClassNodeProp polyfill for Obsidian compat)
│   ├── CodeMirrorEditor.tsx  — React wrapper (EditorView in useRef, props→effects sync, mode toggle); marks the wrapper's parent `.markdown-source-view` and publishes its grandparent as containerEl for plugin toolbars; `readableLineLength` toggles the `cm-full-width` class, `spellcheck`/`spellcheckLanguage` drive the spellcheck Compartment (the DOM `spellcheck` attribute is always `"false"` — Slatebase checks spelling itself). `commitFocusedWidgetEdit()` blurs a focused widget-hosted input while the view is still alive (before `saveCurrentState()`/`destroy()`, on both the tab-switch and unmount paths), since the frontmatter property inputs commit on blur and a destroyed view fires none. `openContextMenuAt()` is shared by the mouse handler and the keyboard-triggered `showContextMenu()`: it looks the misspelled word up in the lint diagnostics, opens the menu immediately, then swaps in the worker's suggestions when they arrive
│   ├── folding.ts             — Markdown-specific CM6 `foldService` (heading-section + nested-list-item folding, since `@codemirror/lang-markdown` has no foldable-block grammar for the stock node-prop-based folding) + `foldMore`/`foldLess` (incremental by heading level) and `toggleFoldProperties` (frontmatter block); backs `fold-*`/`toggle-fold*`/`unfold-all`, registered via `codeFolding()` in CodeMirrorEditor.tsx
│   ├── folding.test.ts        — Unit tests for folding
│   ├── editor-context-menu.ts — Right-click menu inside the editor (replaces the browser's own): clipboard, link, text/paragraph/insert/table submenus (all delegating to `editor:*` core commands so the palette and the menu can't drift apart), "extract selection to new note", and the spelling block — suggestions, "add to dictionary", "ignore for this session", plus the Rechtschreibprüfung submenu (on/off + dictionary). Ends with plugin-contributed `editor-menu` items
│   ├── spellcheck/
│   │   ├── index.ts               — Barrel; module docstring records *why* this exists (the editor owns the context menu, and no browser hands its spelling suggestions to JavaScript)
│   │   ├── protocol.ts            — Worker message types + language metadata (`SpellcheckLanguage`, labels, `DEFAULT_SPELLCHECK_LANGUAGE = 'de'`, `isSpellcheckLanguage()` guard). Separate module so the main thread can name a message without importing the worker's nspell dependency
│   │   ├── spellcheck.worker.ts   — Owns the nspell instance. Fetches `/dictionaries/<lang>.{aff,dic}` as text, answers check/suggest, holds the personal words. `loadToken` drops responses from a superseded load (language switched mid-download); bounded verdict cache (20k entries), cleared on load and on learning a word
│   │   ├── spellcheck-client.ts   — Main-thread front end: one shared lazily-created worker, request/response correlation with a 10 s timeout, change-notification for re-linting. Degrades to "no spellcheck" everywhere — missing `Worker` (jsdom), failed fetch, silent worker — never throws
│   │   ├── spellcheck-extension.ts — `linter()` over `view.visibleRanges` + `misspelledWordAt()` (reads the lint diagnostics, so menu and underline can't disagree) + the wavy-underline theme (`.cm-lintRange.cm-spellError` outranks lint's own `-info` SVG background; `var(--danger)` follows dark mode) + a ViewPlugin that re-lints on `spellcheckRefreshEffect`
│   │   ├── tokenizer.ts           — Which words are worth checking: syntax-tree pass skips code/URLs/HTML tags, regex pass skips `[[wikilinks]]`, `$math$`, `%%comments%%`, `#tags`, frontmatter, bare URLs and e-mail. Ranges widen to whole lines so a viewport edge inside a fenced block can't leak it. Hyphens split words; acronyms and internal-capital identifiers are skipped
│   │   ├── compound.ts            — German compound fallback (see lessons-learned #126). Pure, takes the lookup as an argument so it is testable without a dictionary
│   │   ├── personal-dictionary.ts — the active vault's word list, held in memory so lint passes stay synchronous and loaded from `GET /vaults/:id/spellcheck/words` (server always wins, an empty answer included; a failed request keeps the per-vault `slatebase:spellcheck-personal:<vaultId>` localStorage cache). Adds/removes write through in the background, are rolled back with a toast on failure, and survive a server load still in flight (`loadWindow`). Words are validated like the server does (no whitespace, ≤100 chars). Uploads the old device-wide `slatebase:spellcheck-personal` list (invalid entries filtered, once per session) into the first vault opened, then deletes the key. Vault switches reach the worker as `set-personal`. Plus the in-memory session ignore list
│   │   ├── compound.test.ts       — Compound splitting against a hand-built vocabulary
│   │   ├── tokenizer.test.ts      — What is and isn't offered up for checking
│   │   └── personal-dictionary.test.ts — Persistence, corrupt-storage fallbacks, session ignores
│   └── live-preview/
│       ├── index.ts               — Barrel export for live-preview decorations + extension factory
│       ├── inline-decorations.ts  — Cursor-aware inline formatting decorations (bold, italic, strikethrough, inline code, `==highlight==` incl. the Obsidian 1.14 emoji color classes via `highlight-colors.ts`), HideableRange model
│       ├── link-decorations.ts    — Wikilink + standard-link decorations, click-to-navigate
│       ├── widget-decorations.ts  — Block widgets (callouts with fold/unfold, GFM checkboxes, code-block-processor integration, ```mermaid via `renderDiagram()`)
│       ├── highlight-color-complete.ts — CM6 completion source: typing the opening `==` suggests the five highlight colors (inserts `==🔴 ` etc.); colors come from `plugins/highlight-colors.ts`. Mounted in CodeMirrorEditor alongside plugin completion sources
│       ├── live-preview.css       — CSS styles for live-preview decorations (readable line length, editor wrapper, highlight color classes `cm-lp-hl-*`)
│       └── live-preview-extension.ts — Composes decorations into the CM6 extension (StateField, Compartment, click handler)
│   └── dictation/                — Voice dictation (feature `voice-transcription`). Uses the plain `MediaRecorder` Web API, NOT the plugin-compat layer.
│       ├── dictation-recorder.ts   — DictationRecorder (MediaRecorder wrapper; getUserMedia errors → DictationRecorderError with a stable `reason`: unsupported/permission-denied/insecure-context/failed; picks a supported audio MIME type)
│       └── dictation-controller.ts — DictationController (module singleton, state machine idle/recording/processing/error; records → `apiClient.transcribe` → inserts text at the CM6 cursor via `view.dispatch`; optional audio attachment via the upload path + `![[…]]` embed). Backs the `voice:toggle-dictation` command and DictationIndicator
│   └── slash/                    — In-editor slash-command (`/`) menu. Registered as an INTERNAL EditorSuggest source in `plugins/compat/plugin-context.ts` at vault init (works with no plugin installed), reusing the whole `editor-suggest-*` infrastructure (trigger loop, popover, keymap, stale-guard, one-suggest-at-a-time). Actions delegate to the existing `editor:*`/core commands via the CommandRegistry — one shared implementation with the Command Palette.
│       ├── slash-commands.ts        — The curated `SlashCommand[]` (id, icon, `commandId` OR direct `insert`); single source of truth for the menu. Date/time entries dispatch straight to CM6
│       ├── slash-command-i18n.ts    — DE/EN labels keyed by stable slash id (`core-command-i18n.ts` pattern)
│       ├── slash-trigger.ts         — `detectSlashTrigger()`: `/` at line start / after whitespace, outside code/wikilink/math (syntax tree + cheap same-line scan); returns replacement range + filter query
│       ├── slash-suggest-source.ts  — `createSlashSuggestSource()`: the internal `EditorSuggestInstance` (onTrigger/getSuggestions/renderSuggestion/selectSuggestion). On select, deletes the `/…` trigger text FIRST, then runs the action; filters out entries whose core command does not resolve (never a silent no-op)
│       └── slash-*.test.ts          — Trigger positive/negative + suggest filtering/execution/date-insert tests
├── components/timeline/      — Timeline editing view: `TimelineDayView` (tab `__timeline::YYYY-MM-DD`, opened by the command "Timeline: Tag bearbeiten"; keeps no data of its own), `EntryDialog` (change place with search nearby, add entry), `timelineTab.ts`, `openTimelineDay.ts`. The settings section is `components/settings/TimelineSection.tsx` (Integrationen)
├── companion/                — Companion feature (virtual creature, toggle `companion`, per user *and* vault). Spec `.kiro/specs/companion/`.
│   ├── index.ts              — Barrel export
│   ├── types.ts              — CompanionState, Point/Rect, bubble + snapshot types, machine events
│   ├── defaults.ts           — DEFAULT_COMPANION_SETTINGS (on, name "Slay"), `normalizeCompanionSettings()` (tolerant parse, mirrors the backend schema), `sanitizeCompanionName()`
│   ├── state-machine.ts      — Pure transition function (idle/walk/sleep/play/inspect/happy/remind); no DOM, no timers, rng injected
│   ├── movement.ts           — Pure geometry: rest candidates along the window edges, `pickRestSpot()` that never touches the avoid rectangles, `stepToward()` (instant with reduced motion)
│   ├── reminders.ts          — ReminderScheduler: break/stretch count only *active* time (stretch runs half an interval after break), daily-note time of day, quiet hours (cross-midnight), snooze, "off for today"
│   ├── exercises.ts          — Exercise ids (texts live in i18n `companion.exercises.*`)
│   ├── wordCounter.ts        — DailyWordCounter: counts growth of the active document only, ignores pastes > 500 words, resets at local midnight; numbers and a date only
│   ├── companionController.ts — CompanionController: owns position, state, bubble and the clock; everything from the page comes in through `CompanionEnv` so tests drive it with fake time
│   ├── companionBridge.ts    — Module-level bridge (`notifyCompanion`) for events with no realtime echo: `saveTab` reports `noteSaved` (SSE `vault:change` excludes the writer)
│   ├── zones.ts              — `createDomEnv()`: window size, status-bar floor, the cursor area to keep clear (CM6 `coordsAtPos`), per-vault localStorage for reminder runtime + word counter
│   ├── CompanionOverlay.tsx  — Fixed click-through layer (pointer events only on the resting creature and the bubble), rAF loop (~30 fps, paused while the tab is hidden), page listeners, drag, wiring of bridge/SSE/file-count/word polling; mounted in App.tsx keyed by vault
│   ├── CompanionSprite.tsx   — Inline-SVG drawings (cat, ghost) animated by CSS via `data-state`
│   ├── CompanionProps.tsx    — Basket (`BasketBack`/`BasketFront`, the creature lies between them) and `YarnBall`; main creature only. The basket is shown only while the creature sleeps or walks to sleep (`snapshot.basketVisible`)
│   ├── CompanionBubble.tsx   — Speech bubble (text from i18n, answer buttons, Escape = later); never takes focus
│   └── companion.css         — `--z-companion` (above panels, below modals/menus), animations, reduced-motion
├── plugins/
│   ├── index.ts          — Barrel export (all plugins, types, utilities)
│   ├── types.ts          — MDAST node types (WikilinkNode, EmbedNode, CalloutNode, TagNode), IMAGE_EXTENSIONS, PDF_EXTENSIONS, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS
│   ├── link-resolver.ts  — Wikilink target resolution against DirectoryTree; `resolveWikilinkTargetWithAlternatives()`/`resolveAmbiguousMatch()` disambiguate multiple same-named files (optional `sourcePath` → same folder as source, then shortest path, then alphabetical) and report `alternativeCount` for link tooltips
│   ├── heading-anchor.ts — Heading anchor generation + deduplication tracker
│   ├── preserve-table-code-escapes.ts — Counters mdast-util-gfm-table's pipe-unescaping inside inline code spans (Obsidian verbatim rendering)
│   ├── inline-html.ts    — Allowlist + attribute parsing for the safe subset of inline raw HTML (`<font color>`, `<mark>`, `<span style>`, …); shared by Live Preview (inline-decorations.ts, styled span) and reading view (ViewMode.tsx, real element) so both agree on what renders vs. stays literal text
│   ├── highlight-colors.ts — Single source of truth for the six highlight colors (`==text==` yellow default + 🔴🟠🟢🔵🟣), their emoji→name→CSS-class mapping and `matchHighlightColor()`. Imported by the Live Preview decorator, the reading-view remark plugin AND the `==`-autocomplete so the three surfaces can't drift on which emoji means which color
│   ├── highlight/
│   │   └── plugin.ts     — remarkHighlight: transformer that rewrites `==...==` runs in text nodes into `highlight` mdast nodes → `<mark class="hl-<color>">` (ViewMode). Reading view rendered `==` as literal text before this existed (Live Preview already decorated it); transformer-only, same pattern as breaks/block-ref
│   ├── wikilink/
│   │   ├── syntax.ts     — micromark tokenizer extension for [[...]] syntax
│   │   ├── mdast-util.ts — fromMarkdown + toMarkdown handlers
│   │   ├── plugin.ts     — remark plugin wrapper (remarkWikilink)
│   │   └── extract.ts    — extractWikilinks() utility for knowledge graph
│   ├── embed/
│   │   ├── syntax.ts     — micromark tokenizer extension for ![[...|...]] syntax (with pipe separator for size/display), detectEmbedType() (image/pdf/audio/video/note)
│   │   ├── mdast-util.ts — fromMarkdown + toMarkdown handlers (target, heading, display fields)
│   │   ├── plugin.ts     — remark plugin wrapper (remarkEmbed)
│   │   └── media-embed.test.ts — Unit tests for audio/video embed type detection (22 tests)
│   ├── callout/
│   │   ├── transform.ts  — MDAST transformer (blockquote → CalloutNode)
│   │   ├── serializer.ts — toMarkdown serializer
│   │   └── plugin.ts     — remark plugin wrapper (remarkCallout)
│   ├── tag/
│   │   ├── syntax.ts     — micromark tokenizer extension for #tag syntax
│   │   ├── mdast-util.ts — fromMarkdown + toMarkdown handlers
│   │   ├── plugin.ts     — remark plugin wrapper (remarkTag)
│   │   ├── extract.ts    — extractTags()/extractInlineTags()/extractFrontmatterTags(): a deliberate port of the backend's `link-index/tag-extractor.ts`, not a reuse of this folder's tokenizer — predicts what the *indexer* will record for the currently-edited document (documentPanelActions.ts's `loadDocumentTags`, for TagsView's live overlay), so it must match the indexer's rules, not the editor's rendering rules. The two differ on `#` at a line start and a leading underscore; keep this in sync with the backend file by hand
│   │   └── extract.test.ts — Unit tests for extract.ts
│   ├── block-ref/
│   │   ├── marker-parser.ts    — MDAST transformer for block reference markers (^block-id)
│   │   ├── marker-serializer.ts — toMarkdown extension for block refs
│   │   └── plugin.ts           — remark plugin wrapper (remarkBlockRef)
│   ├── breaks/
│   │   └── plugin.ts     — remark plugin (remarkBreaks) converting soft line breaks to hard breaks (Obsidian default)
│   ├── footnote/
│   │   ├── plugin.ts     — remark plugin (remarkFootnotes) numbering GFM footnotes by reference order; stamps `fnNumber`/`fnFirstRef` on references and the ordered entry list on the root, which ViewMode renders as the footnote list below a note
│   │   └── footnote.test.ts — Unit tests for numbering, repeated references, unreferenced definitions (6 tests)
│   ├── math/
│   │   ├── syntax.ts     — micromark tokenizer extension for inline $...$ math (boundary rules)
│   │   ├── mdast-util.ts — fromMarkdown/toMarkdown handlers + mathBlockTransformer ($$...$$ → MathBlockNode)
│   │   ├── types.ts      — MathInlineNode, MathBlockNode interfaces + mdast module augmentation
│   │   ├── plugin.ts     — remark plugin wrapper (remarkMath: inline tokenizer + block transformer)
│   │   ├── index.ts      — Barrel export
│   │   └── math.test.ts  — Unit tests for syntax/serialization (14 tests)
│   ├── appearance/           — User-facing appearance customization (CSS Snippets), distinct from plugin CSS
│   │   ├── snippet-injector.ts — SnippetInjector (unscoped `<style data-snippet-id>` injection — deliberately does NOT reuse compat/css-injector.ts's `[data-plugin-id]` scoping, since user snippets must affect the whole app, e.g. `body`/`:root` overrides)
│   │   └── snippet-injector.test.ts — Unit tests for SnippetInjector
│   │   ├── theme-injector.ts — ThemeInjector (one `<style data-slatebase-theme>` placed before the snippet tags; sets `data-obsidian-theme` on <html>, which switches on theme-bridge.css)
│   │   ├── theme-injector.test.ts — Unit tests for ThemeInjector
│   │   ├── theme-bridge.css  — Gated on `:root[data-obsidian-theme]`: derives Slatebase tokens (`--bg-*`, `--text-*`, `--border-*`, `--accent*`, fonts) from Obsidian variables on `body`, and binds editor typography (headings, bold/italic, `--file-line-width`). Compat variables live on `:root`, the bridge on `body` — no cycle
│   │   └── theme-bridge.test.ts — Guards the mapping, the marker gate and the compat defaults
│   └── compat/           — Obsidian Plugin Compatibility Layer
│       ├── types.ts      — TFile, TFolder, TAbstractFile, CachedMetadata, PluginManifest, PluginRegistryEntry, etc.
│       ├── errors.ts     — PluginError, ManifestValidationError, BundleEvaluationError, LifecycleError, etc.
│       ├── event-system.ts — IEventEmitter (on/off/trigger/offref/removeAllListeners); `on(event, cb, context)` binds the optional third argument as the callback's `this`, as Obsidian's API does
│       ├── manifest-parser.ts — Manifest parsing with Zod validation + semver comparison
│       ├── install-globals.ts — Installs the `window.obsidian` namespace + DOM/window globals plugin bundles expect; explicit idempotent entry point (registration order: DOM patches → real API → obsidian-api-extensions → fallback-shims). Base classes are wrapped so plugins can extend them from native `class ... extends` *and* from the ES5-downlevel `_super.call(this, …)` output older community bundles ship (`new.target` tells the two call shapes apart). Node's `Buffer` and the `path` shim are installed here too — before bundle evaluation, not at `onload()`, since plugins reference them at module top level. Also home to the single real view/modal class chain (Component → View → ItemView → FileView → EditableFileView → TextFileView → MarkdownView, and MarkdownRenderChild → MarkdownRenderer → MarkdownPreviewView, and MarkdownEditView, and Modal → SuggestModal → FuzzySuggestModal) so `instanceof` and the prototype chain behave as plugins expect
│       ├── global-extensions.ts — Obsidian-compatible prototype patches (Array.remove/first/last, String.contains, Element.find/findAll, Math.clamp, etc.) — imported synchronously before any plugin bundle evaluates
│       ├── fallback-shims.ts — Last-resort no-op/minimal implementations for anything install-globals + obsidian-api-extensions leave unclaimed; registered last so real shims always win
│       ├── async-lifecycle.ts — Containment for lifecycle hooks a plugin declared `async`. Obsidian's `load()`/`unload()` return `void`, so every caller drops the promise an `async onload()`/`onunload()` returns — a rejection in the *asynchronous* part of a teardown then surfaces as a bare "Uncaught (in promise)" with no plugin id, and during a vault switch lands after the next vault's plugin system is already being built. Every lifecycle call site (`install-globals.ts`, `fallback-shims.ts`, `plugin-loader.ts`) hands its return value here: non-thenables pass through untouched, a thenable gets an immediate rejection handler, and an unload's promise is parked on the instance in a `WeakMap` for `takePendingUnload()`
│       ├── plugin-loader.ts — PluginLoader (bundle evaluation, lifecycle, timeout, cleanup, @lezer/* stubs). `deactivatePlugin()` awaits a parked `async onunload()` before `sandbox.cleanup()` — bounded to 3s, because a hung teardown must not block a vault switch
│       ├── plugin-registry.ts — PluginRegistry (frontend state, backend persistence); `hydrateManifests()` overwrites the id-only placeholders restored from `_registry.json` (whose schema carries no manifest) with the real `manifest.json` content, so plugins don't report version "0.0.0" back to themselves
│       ├── sandbox.ts    — PluginSandbox (vault isolation, storage namespace, network allowlist, blocking detection)
│       ├── settings-manager.ts — SettingsManager (loadData/saveData per plugin per vault); tracks its own recent writes (2s) so the `plugin-settings:change` broadcast triggered by a save is not delivered back to the tab that made it as an "external" change
│       ├── setting-tab.ts — PluginSettingTab, Setting, SettingGroup (1.11+ grouped settings with optional search/extra-button header — a real extendable class, since plugins subclass it and `class X extends undefined` throws at bundle parse time), UI components, DOM extensions, icon registry, Modal, Plugin class (synchronous global registration). `Setting` also has the three undocumented 1.13 row-action methods some official plugins declare and call themselves (missing from the published `obsidian.d.ts`): `setIcon()` (leading row icon), `setAction()` (whole row clickable), `setNavigable()` (same plus a chevron, for rows that open another page) — `setAction`/`setNavigable` share one click/keyboard-activation binding, later calls just swap the callback
│       ├── setting-tab-registry.ts — Tracks which plugins registered a PluginSettingTab (via addSettingTab), so the Plugin Management UI can mount tab.containerEl
│       ├── declarative-settings-renderer.ts — Renders Obsidian 1.13+ `getSettingDefinitions()` declarative settings arrays (group/list/page/controls) into Setting/*Component UI
│       ├── obsidian-api-extensions.ts — Extended APIs: Events, Scope, Keymap, SecretStorage (one write-through-cached instance per vault via `getVaultSecretStorage`, backed by the keychain API), utility functions, MarkdownPreviewRenderer, DOM globals (async loaded as supplement) + `OBSIDIAN_API_VERSION` behind `requireApiVersion()`. `Scope.handleKey()` and the module-level `Keymap` scope stack really dispatch (a single global keydown listener walks the stack) instead of only collecting handlers — inert until a plugin calls `app.keymap.pushScope()`. `sanitizeHTMLToDom()` strips inline event-handler attributes and `javascript:`/dangerous `data:` URLs, not just `<script>` tags. `renderComponentIcon()` is `ExtraButtonComponent.setIcon()`'s Lucide/custom-SVG resolver (same logic `ButtonComponent.setIcon()` in `setting-tab.ts` implements separately) — `Setting`/`SettingGroup`'s `addExtraButton()` construct a real `ExtraButtonComponent`, so all three call sites share one implementation.
│       ├── metadata-parser.ts — `parseMetadata()`: the single producer of Obsidian-shaped `CachedMetadata` from raw Markdown — headings, embeds, sections, listItems, footnotes/footnoteRefs, referenceLinks, frontmatterLinks alongside frontmatter/tags/links/blocks. Best-effort CommonMark approximation (same bar as `parseBlocks`/`scanFencedCodeBlocks`), not a spec-compliant parser
│       ├── editor-shim.ts — EditorShim (Obsidian Editor API; backend priority CM6 EditorView → textarea → internal buffer; setEditorViewAccessor wired once at vault init). Instantiate via `EditorShim.create()`, not `new`: that wraps it in the same non-emulated-access Proxy every other shim has, so an undocumented `editor.*` is a logged, enumerable gap rather than a bare TypeError thrown from inside plugin code
│       ├── editor-suggest-manager.ts — EditorSuggestManager (module-level singleton: registry of EditorSuggest instances, trigger-detection state machine, async generation guard, open/close lifecycle)
│       ├── editor-suggest-popover.ts — EditorSuggestPopover (fixed-position dropdown DOM, coordsAtPos positioning, viewport clamping, renderSuggestion loop, keyboard-nav selection, scroll-into-view)
│       ├── input-suggest-popover.ts — Same dropdown for `AbstractInputSuggest`, anchored to a plain `<input>`/contenteditable via `getBoundingClientRect()` instead of CM6 `coordsAtPos()`; shares the `.suggestion-*` CSS
│       ├── editor-suggest-extension.ts — CM6 ViewPlugin (trigger loop on selectionSet/docChanged) + Prec.highest keymap (↑↓ Enter Tab Esc interception when popover is open)
│       ├── markdown-renderer.ts — MarkdownRenderer (lightweight regex-based markdown-to-HTML). Serves as the synchronous initial implementation during bundle evaluation; the full remark pipeline from `shims/markdown-renderer-shim.ts` patches over the static methods before any plugin's `onload()` fires
│       ├── markdown-sections.ts — Maps rendered code blocks back to their source line range (getSectionInfo) by re-scanning the source for fenced blocks in document order
│       ├── block-cache.ts — Parses `^block-id` markers out of Markdown so `[[note#^id]]` links and CachedMetadata.blocks resolve
│       ├── ribbon-icon-registry.ts — Module-level ribbon icon registry (addRibbonIcon store + change listeners). Rendered by `PluginRibbonIcon`, whose button also carries Obsidian's `side-dock-ribbon-action` class so plugin CSS matches; the click callback forwards the real `MouseEvent` (not called with no arguments) since plugins read `evt.shiftKey`/`ctrlKey` (Excalidraw)
│       ├── status-bar-registry.ts — Module-level registry for addStatusBarItem() entries; notifies the StatusBar component on change. Items carry both `status-bar__plugin-item` (ours, styled) and `status-bar-item` (Obsidian's, what plugin CSS targets)
│       ├── command-registry.ts — CommandRegistry (addCommand → returns the Command like Obsidian does, getCommand, removeAll, search, hotkeys, editorCallback/editorCheckCallback; executes callbacks inside withPluginContext)
│       ├── plugin-execution-context.ts — Tracks which plugin's code is currently executing (withPluginContext/getCurrentPluginId) so createEl() can tag elements with data-plugin-id; scopeForPlugin() binds the id into a closure for call sites that must survive `await`
│       ├── lucide-icons.ts — Resolves Obsidian's built-in icon names (Lucide IDs + `-glyph` aliases) to SVG via lucide-react's per-icon dynamic-import map — real Obsidian ships the whole set, our addIcon() registry alone left plugin buttons blank. `preloadAllBuiltInIcons()` eagerly resolves the entire built-in icon set into the cache, once per session, *before* the first plugin bundle evaluates, because Obsidian's `getIcon()` is synchronous and plugins may freeze its result into a vDOM tree at module load (Excalidraw), where a later async fill-in lands on a node nothing points at.
│       ├── browser-path-shim.ts — Browser-safe subset of Node's POSIX `path` (normalize/join/resolve/relative/dirname/basename/extname/parse/format, `posix`/`win32` self-aliases) for mobile-compatible plugins; transforms path strings only, never grants filesystem access
│       ├── code-block-processor-registry.ts — CodeBlockProcessorRegistry (registerCodeBlockProcessor, processCodeBlocks, runPostProcessors, MarkdownRenderChild lifecycle)
│       ├── css-injector.ts — CSS injection with scoped selectors (data-plugin-id); each rule emits both a descendant form (`[scope] sel`) and a self form (`sel[scope]`) so plugin UI inserted into shared workspace DOM — which has no scoped ancestor — still matches. Obsidian's host marker classes (`OBSIDIAN_HOST_BODY_CLASSES`) are the one thing not folded into the scope — they stay as a prefix in front of it, on *every* generated alternative
│       ├── compatibility-analyzer.ts — Multi-layer browser compatibility analysis (isDesktopOnly gate, Node.js module detection, Obsidian API pattern matching, SUPPORTED_METHODS set). Methods that degrade gracefully and self-explanatorily (both sidebars merge into the Context Panel) count as supported and explain the substitution in the console at call time; the pre-install warning list is reserved for reduced behavior likely to actually break a plugin. Split APIs (`createLeafBySplit`/`splitActiveLeaf`) are real panes now, not degraded tabs
│       ├── platform-detection.ts — Runtime device/Platform flags (Obsidian's are Electron build constants; Slatebase derives isMobile/isDesktop etc. at runtime since one build serves both)
│       ├── api-gap-registry.ts — Records which no-op Proxy-trapped API a plugin read vs. actually called, so silently-unimplemented API usage is diagnosable instead of invisible. Covers App, Workspace, WorkspaceLeaf, Vault, VaultAdapter, MetadataCache, FileManager, FileExplorerView, Editor and the fallback namespace; inspect at runtime via `window.__slatebasePluginApiGaps()`
│       ├── log.ts — Shared console helpers with meaningful severity: `debug*` = deliberate compat trade-off (expected), `warn*` = real gap (actionable); `*Once` variants dedupe by key so render/event-path call sites log one line per session instead of flooding
│       ├── core-commands.ts — Obsidian's built-in `editor:*` commands (formatting, lists, headings, tables) registered against the CommandRegistry, so `executeCommandById('editor:toggle-code')` resolves like a real install; no-Slatebase-equivalent commands are registered as literal no-ops rather than left unresolvable
│       ├── core-commands-app.ts — The core commands needing app-level React state (`workspace:*`, `file-explorer:*`, `app:*`, `theme:*`, Graph/Canvas/Daily Notes, side panels); registered once by CommandPaletteContainer and fed fresh state via a ref. `app:go-back`/`app:go-forward`/`switcher:open` (formerly no-ops) now call `h.onNavigateBack`/`onNavigateForward`/`onOpenQuickSwitcher`; `workspace:next-tab`/`previous-tab` (`activateTabByOffset()`, wrap-around) predate this but only got a default keybinding now; `graph:open-local` (formerly a no-op) now calls `h.onOpenLocalGraph(activeTab.filePath)`, guarded against sentinel (non-file) active tabs
│       ├── body-classes.ts — Syncs Obsidian's `theme-dark`/`theme-light` + platform marker classes (`is-mobile`, `mod-macos`, …) onto `document.body`; plugin CSS and runtime theme checks read those, while Slatebase's own state lives in `data-theme` on `<html>`. Exports `OBSIDIAN_HOST_BODY_CLASSES` as the single source of truth, which `css-injector.ts` imports so the setting and the scoping side cannot drift
│       ├── active-workspace-shim.ts — Module-level get/set for the current vault's WorkspaceShim, so native UI outside the PluginProvider tree (file-explorer context menu) can fire `file-menu`/`files-menu`
│       ├── obsidian-components.css — Structural CSS for the Obsidian component classes the shims render (`.menu`, `.suggestion-item`, `.prompt`, `.notice`, `.svg-icon`, `.modal-title`, Setting/*Component controls). The sibling `obsidian-compat.css` maps our design tokens onto Obsidian's ~605 CSS variables (what plugins *read*); this file is the other half — the classes plugin CSS *writes against*, which Obsidian ships in its app stylesheet and plugin authors assume exists
│       ├── plugin-context.ts — PluginProvider + usePluginContext hook (vault-scoped instances, FCP loading, activeViews/sidebarViews state)
│       ├── plugin-event-bridge.ts — usePluginEventBridge hook (tab→workspace, save→cache, tree→resolved, leaf events)
│       ├── plugin-menu-bridge.ts — Bridges Obsidian's four `workspace.on(...)` context-menu events (`file-menu`, `files-menu`, `editor-menu`, `url-menu`) to Slatebase's `ContextMenu`. Every right-click surface builds its native items first, then appends `buildPluginMenuItems()`
│       ├── core-command-i18n.ts — German/English display names for the core commands, keyed by the same full command ID. The IDs themselves stay fixed and language-independent (plugins resolve them); only the palette label is localized, and keeping it here means translating never touches the command spec arrays
│       ├── menu.ts — `Menu`/`MenuItem`/`MenuSeparator`, extracted out of `installObsidianGlobals()` so entries are real class instances rather than object literals — plugins narrow menu entries with `instanceof MenuItem`/`instanceof MenuSeparator`, which only holds if these are the same classes `addItem()`/`addSeparator()` construct
│       ├── file-explorer-dom-registry.ts — Live DOM registry behind `workspace.getLeavesOfType('file-explorer')[0].view.fileItems`, Obsidian's undocumented-but-supported path for plugins that inject DOM straight into a tree row (Iconize is the known consumer). `titleEl` points at the row's title button, whose React children keep a stable count/order, so plugin-inserted nodes survive re-renders
│       ├── embed-registry.ts — `app.embedRegistry`: undocumented core API (absent from the public `obsidian.d.ts`) through which plugins render custom non-Markdown embeds for `![[file.ext]]` — Supernote, tldraw, PDF++, drawio and obsidian-dev-utils' EmbedExtensionsComponent rely on it. Shape cross-checked against obsidian-typings and those plugins' source
│       ├── hover-link-bus.ts — Routes hover-preview requests (Slatebase's own links + plugins' `workspace.trigger('hover-link', …)`) to the HoverPreview popover
│       ├── file-view-registry.ts — FileViewRegistry (content-based + extension-based view routing, registerExtensionsForPlugin, active file view lifecycle for TextFileView-based plugins like Kanban)
│       ├── view-registry.ts — ViewRegistry (plugin-ownership tracking, location-aware leaf creation, sidebar callbacks). `ItemView.containerEl` keeps Obsidian's two-child shape (header at `children[0]`, contentEl at `children[1]`) — header actions go inside the header, never as a sibling before contentEl, which plugins read positionally. `WorkspaceLeaf.getRoot()` reports `rightSplit` for sidebar leaves and `rootSplit` otherwise, which is how plugins tell the two apart
│       ├── obsidian-compat.css — Obsidian-compatible CSS Custom Properties (~590 vars mapped to Slatebase tokens, Dark Mode: fonts/weights, sizing scale, code + tag tokens, accent HSL components, input shadows) + `position: relative` on `.markdown-source-view`/`.view-content` so plugin UI anchored to the editor pane sizes against the pane, as it does in real Obsidian
│       ├── tab-view-bridge.ts — TabViewBridge (module-level bridge: ViewRegistry → TabProvider for plugin view tabs)
│       ├── pane-split-bridge.ts — PaneSplitBridge (module-level bridge: workspace shim → pane tree). `requestPaneSplit(direction)` from `createLeafBySplit`/`splitActiveLeaf`/`getLeaf('split')` splits the ACTIVE pane (new empty pane becomes active → the plugin's `setViewState` lands its view there via the `useTabContext` bridge); returns false with no listener mounted so the shim falls back to a plain tab (tests/headless)
│       ├── pane-split-bridge.test.ts — Bridge contract + shim split-method wiring (direction mapping, plain-tab fallback)
│       ├── tab-view-bridge-wiring.test.ts — Integration tests for TabViewBridge wiring
│       ├── notice.test.ts — Unit tests for the `Notice` shim: real container/notice/message tree, DocumentFragment kept as markup instead of flattened, and the live `noticeEl` — not a copy — handed to the toast bridge
│       ├── deliberate-noops.test.ts — Pins down that every intentionally unimplemented stub logs (CM5 legacy, Vim adapter, foldManager, onNodeInserted/onWindowMigrated, bootstrap `app.commands`) and at the right severity — debug for a trade-off with a working alternative, warn where plugin code silently will not run
│       ├── editor-shim.gap.test.ts — Unit tests for `EditorShim.create()`'s Proxy net: emulated methods pass through with `this` intact, unknown ones answer with a logged no-op recorded in the gap registry, and `then` stays undefined so an awaited editor cannot hang
│       └── shims/
│           ├── app-shim.ts — AppShim (Proxy-based, vault/workspace/metadataCache/fileManager/plugins/isMobile/appId/secretStorage/loadLocalStorage/saveLocalStorage); `commands` + `hotkeyManager` are backed by the shared CommandRegistry (findCommand/listCommands/executeCommandById, defaultKeys/addDefaultHotkeys), `workspace` is wrapped with scopeForPlugin so its callbacks stay plugin-tagged. `App.scope` is one shared `Scope` across every AppShim (real Obsidian has a single App, so `app.scope.register()` from different plugins accumulates into one hotkey set) and is pushed onto the scope stack once, never popped. Also `metadataTypeManager` (undocumented frontmatter property-type registry — obsidian-tasks registers its field types on startup; Slatebase has no Properties view to reflect them into, so it just echoes back what was registered; it also serves inert type widgets — `registeredTypeWidgets`, `getWidget`/`getAssignedWidget`/`getTypeInfo`, `unsetType` — that Nested Properties reads and patches, with an `unknown` fallback widget and own-key lookups only)
│           ├── vault-shim.ts — VaultShim (read/modify/create/delete/copy/getFileByPath/readBinary/modifyBinary/process/append/exists/configDir/events); create/delete/rename/createFolder also patch the local `directoryTree` snapshot immediately (returning a new tree, not mutating in place) so the synchronous cache-only APIs — `getAbstractFileByPath`/`exists`/`getFileByPath`, which cannot await — don't answer from stale state before the realtime round-trip lands (Templater creates a file and looks it up in the same tick). `onFileRead`/`onFileWrite` callbacks (wired in `plugin-context.ts`) feed `MetadataCacheShim.populateFromContent()`/`refreshFileCache()` after every read/write, so `getFileCache()` never answers from a stale or empty cache. `TFile.stat.mtime`/`ctime` come from the backend's directory-tree scan (real `fs.stat()`), falling back to "now" only for locally-synthesized nodes (e.g. a file just created, ahead of the next tree refresh). `getResourcePath()` appends a `&token=` query param so an `<img>`/`<video src>` (no way to attach an Authorization header) can still authenticate against the raw-file route
│           ├── vault-adapter-shim.ts — VaultAdapterShim (Obsidian-compatible DataAdapter API: exists, read, write, list, stat, mkdir, remove, rename)
│           ├── workspace-shim.ts — WorkspaceShim (full Leaf API + getActiveViewOfType synthetic view for the MarkdownView/FileView/ItemView family, onLayoutReady error-isolation); every leaf `getLeaf()` hands back carries the built-in "empty"-type view instead of null (plugins call `leaf.view.getViewType()` right after `getLeaf()`, before `setViewState()` attaches a real one), and the reuse branch looks for that empty view rather than a null one, and layout/leaf events re-fire once the CM6 editor mounts. `iterateLeaves()`/`onLayoutChange()` legacy aliases; `hoverLinkSources` getter exposes the `hover-link-bus.ts` registry. `createLeafBySplit`/`splitActiveLeaf`/`getLeaf('split')` create REAL panes via `pane-split-bridge.ts` (Obsidian's divider-named direction mapped to our layout-named `SplitDirection`), falling back to a plain tab when no pane host is mounted
│           ├── metadata-cache-shim.ts — MetadataCacheShim (getFileCache, resolvedLinks, changed/resolved events, getTags, fileToLinktext, blockCache, getCachedFiles); content parsing is delegated to `metadata-parser.ts`
│           ├── file-manager-shim.ts — FileManagerShim (renameFile, processFrontMatter, generateMarkdownLink, getNewFileParent, createNewFolder, createAndOpenMarkdownFile, trashFile, promptForFileRename, promptForFileDeletion, promptForFolderDeletion, getAvailablePathForAttachment)
│           └── markdown-renderer-shim.ts — MarkdownRendererShim (unified/remark MDAST→HTML pipeline); `registerMarkdownRendererGlobal()` patches the static `render()`/`renderMarkdown()` methods onto the instanziable MarkdownRenderer class defined in `install-globals.ts` — does NOT replace the class (would break the instanceof chain)
├── state/
│   ├── index.ts          — AppProvider, appReducer, action creators
│   ├── authState.ts      — Auth reducer + types
│   ├── authContext.ts    — AuthProvider + useAuthContext hook
│   ├── tabState.ts       — Tab reducer + types; `TabMode` is `'source' | 'live-preview' | 'reading'` (reading = read-only `ViewMode`); `SET_MODE` sets a tab's mode directly (breadcrumb switcher), `TOGGLE_MODE` flips reading⇄`lastEditMode` (the editable mode the tab last showed). `migratePersistedMode()` maps the legacy `'edit'`→`source`/`'view'`→`live-preview`. `TabEntry.pinned` (survives `CLOSE_OTHER_TABS`/`TOGGLE_PIN`) and `TabState.closedTabsHistory` (capped `MAX_CLOSED_TABS_HISTORY`=20, `POP_CLOSED_TAB`) back `workspace:toggle-pin`/`workspace:undo-close-pane`
│   ├── tabContext.ts     — TabProvider + useTabContext hook. With a `PaneTreeProvider` above (the real app), it is a BRIDGE: the global tab context mirrors the ACTIVE pane's `tabState` and every `tabDispatch` is routed to that pane as a `PANE_TAB_ACTION`, so the ~8 existing `useTabContext()` consumers (App.tsx, navigation history, Command Palette, FileExplorer, GraphView, plugin-context) run unchanged against the active pane. Standalone (unit tests, no pane tree) it falls back to its own `useReducer(tabReducer)` — the legacy single-row behavior
│   ├── paneTreeState.ts  — Split-pane layout: `PaneNode`/`SplitNode`/`PaneTree` types + a pure reducer (`SPLIT_PANE`, `CLOSE_PANE`, `FOCUS_PANE`, `RESIZE_SPLIT`, `MOVE_TAB_TO_PANE`, `SPLIT_PANE_WITH_TAB` copy/move, `PANE_TAB_ACTION`). Every tab-level change delegates to the UNCHANGED `tabReducer` per pane, so pinning/close-others/undo-close/path-updates are reused, not rewritten. Leaves collapse when emptied (last pane stays); sizes are ratios summing to 1 with a `MIN_PANE_RATIO` floor + normalization. Also the content-free persistence helpers (`serializePaneTree`/`rehydratePaneTree`, `migrateFlatTabsToPaneTree`, lenient `parsePersistedPaneTree`) backing Phase 4
│   ├── paneTreeContext.ts — PaneTreeProvider + `usePaneTree` (derived active-pane tab state + active tab id). `initialTree` prop seeds the reducer verbatim from a restored/migrated tree before first render
│   ├── paneTabContext.ts — PaneTabProvider: a PANE-LOCAL `TabContext.Provider` supplying one specific pane's `tabState` and routing its dispatches to THAT pane (not the active one), so each pane renders its own `TabBar`/`TabContent`. Distinct from the active-pane bridge in `tabContext.ts`
│   ├── paneTreeState.test.ts — Pane-tree reducer + persistence tests (split, collapse, focus, resize, move-between-panes, edge-split, round-trip, migration, lenient parse)
│   ├── tabActions.ts     — openTab, saveTab action creators (+ recentFilesStore.add on open); undoCloseTab() re-fetches content fresh rather than restoring the closed TabEntry's stale snapshot, then restores its pinned flag (OPEN_TAB always resets pinned to false)
│   ├── activeCanvasBridge.ts — Module-level "active canvas controller" registry (same active-instance pattern as `editor/plugin-extensions.ts`'s active-editor tracking) so `core-commands-app.ts` can reach the mounted CanvasView's `jumpToSelectedGroup()` without a direct reference into its CanvasProvider state
│   ├── noteComposer.ts   — Shared logic for `note-composer:split-file/extract-heading/merge-file`: find the heading section at the cursor, sanitize a heading into a filename, cut a range into a new file linked back via `[[fileName]]`. `rewriteExtractedLinks()` relativizes bare-name wikilinks in the extracted text that would resolve differently from the new note's location (Obsidian 1.13 "update links on extract"); a no-op while the new note stays in the source folder
│   ├── zoomStore.ts      — App-wide zoom level (0.5–2.0), thin wrapper over `vaultSettingsStore` (per user *and* vault, was a flat localStorage value shared by every vault); backs `window:zoom-in/out/reset-zoom`, applied via `document.body.style.zoom` in App.tsx
│   ├── navigationHistoryState.ts   — Back/forward navigation history reducer (RECORD_VISIT/GO_BACK/GO_FORWARD/DROP_ENTRY/CLEAR), session-only, MAX_STACK_SIZE 50
│   ├── navigationHistoryContext.ts — NavigationHistoryProvider + useNavigationHistory hook. Records a visit centrally via a `useEffect` watching `tabState.activeTabId` (not threaded through every click handler) — GO_BACK/GO_FORWARD suppress the resulting auto-record via a ref flag so they don't re-record their own tab activation
│   ├── chatState.ts      — Chat reducer + types (conversations, messages, unread)
│   ├── chatContext.ts    — ChatProvider + useChatContext hook
│   ├── chatActions.ts    — loadConversations, sendMessage, leaveConversation, etc.
│   ├── panelState.ts     — Generic split-section/tab-ordering reducer shared by both side panels (`side-panel/SidePanel.tsx`) — layout only, not document-derived content. MAX_SECTIONS 3
│   ├── panelState.test.ts — Unit tests for panelState reducer
│   ├── panelContext.ts   — LeftPanelProvider/RightPanelProvider + useLeftPanelContext/useRightPanelContext — both wrap the same `usePanelState` hook (reducer + `vaultSettingsStore`-backed persistence, per user *and* vault), differing only in which panel (`'sidebar'`/`'context'`) they pass to `persistence.ts` and their default view set
│   ├── documentPanelData.ts — DocumentPanelState reducer + types (outline, forward/backlinks, unlinkedMentions, tags, properties, footnotes) and the `useDocumentPanelData` hook (owns the effects: document switch, debounced content re-parse, tag list reload — now on vault change, `directoryTree` change (create/delete/move/rename elsewhere going stale, most visibly a deleted note's tags lingering) or `documentPath` change (a save re-indexes without changing the file set) — live backlinks refresh, live unlinked-mentions refresh, all via `onRealtimeVaultChange`). Footnotes are parsed from the editor buffer in the document-switch and debounced-content effects (`extractFootnotes`). `applyDocumentTags()` layers the open document's own live-parsed tags (see `documentPanelActions.ts`'s `loadDocumentTags`) over the backend's vault-wide list, so typing a tag or deleting one shows up in the panel immediately rather than after the next save. Side-agnostic: doesn't care which panel currently hosts Outline/Links/Tags/Properties/Footnotes, see `panelState.ts`
│   ├── documentPanelActions.ts — loadOutline, loadForwardLinks, loadBacklinks, loadUnlinkedMentions (search-based, filters out matches already inside a wikilink via extractWikilinks/resolveWikilinkTarget), linkUnlinkedMention (rewrites one occurrence into a wikilink and saves), loadTags (optional `showLoading` — false for a background refresh after a mutation, so an already-visible list doesn't flicker to "Loading…"), loadDocumentTags (parses the open document's tags client-side via `plugins/tag/extract.ts`, purely local), loadProperties, loadPropertyTypes, expandTag
│   ├── documentPanelActions.test.ts — Unit tests for loadUnlinkedMentions/linkUnlinkedMention
│   ├── propertyTypes.ts  — Frontend-side property type definitions (PropertyType, PropertyTypeEntry, PropertyTypeOptions, PropertyTypeRegistry) — mirrors backend types for API communication
│   ├── featureState.ts   — Feature toggle reducer + types (FeatureToggleInfo, optimistic update/rollback)
│   ├── featureContext.ts — FeatureProvider + useFeatureContext hook (isEnabled helper)
│   ├── featureActions.ts — loadFeatures, toggleFeature action creators
│   ├── searchState.ts    — Search reducer + types (query, results, replace, activeResultId)
│   ├── searchContext.ts  — SearchProvider + useSearchContext hook
│   ├── searchActions.ts  — performSearch, performMultiVaultSearch, performReplace, performSingleReplace
│   ├── realtimeState.ts  — Realtime reducer + types (connectionStatus, reconnectAttempts, lastEventId)
│   ├── realtimeContext.ts — RealtimeProvider + useRealtimeContext hook
│   ├── realtimeActions.ts — computeReconnectDelay, RealtimeAction types
│   ├── realtimeChatBridge.ts — Module-level bridge: SSE chat events → ChatProvider (cross-provider communication)
│   ├── revealFileBridge.ts — Bridge for `slatebase:reveal-file`. FileExplorer only listens while its tab is the active view, so a caller that just switched the panel to 'explorer' dispatches before the listener exists — a race the explorer always loses. `requestReveal` also parks the request at module scope, so the explorer can pick it up once on mount
│   ├── fileOpBridge.ts        — Same bridge pattern for `slatebase:rename-file`/`slatebase:delete-file`, so surfaces outside the File Explorer (tab bar, backlinks, search hits, graph nodes) trigger the explorer's own rename/delete flow instead of duplicating tree refresh + tab/favorites updates
│   ├── fileNavigation.ts      — Convenience wrappers over those bridges for non-explorer context menus: each first activates the explorer view via the `file-explorer:open` core command, then issues the reveal/rename/delete request
│   ├── openInSplitBridge.ts   — Module-level bridge for „open in split" (Split Panes): a file-open surface detecting the Ctrl/Cmd+Alt+click modifier (`isOpenInSplitModifier`) calls `requestOpenInSplit`; `CommandPaletteContainer` subscribes once, splits the active pane into a fresh pane and opens the file there via `PANE_TAB_ACTION` on the new pane id (tick-safe — the active-pane `tabDispatch` closure still points at the old pane in the same tick). Wired in the File Explorer row; Search/Switcher/editor-wikilink can adopt the same bridge
│   ├── linkCountsBridge.ts    — Publishes the active document's forward/backlink counts (already computed in App.tsx for the Links panel) to the status bar, keeping status bar items self-contained rather than prop-driven
│   ├── realtimeVaultBridge.ts — Module-level bridge: SSE vault:change events → AppProvider (tree refresh + tab reload)
│   ├── pluginSettingsChangeBridge.ts — Same module-level bridge pattern for SSE `plugin-settings:change` → PluginProvider, which resolves the PluginInstance and calls its `onExternalSettingsChange()` (RealtimeProvider sits above PluginProvider, so it cannot reach the loader directly)
│   ├── useEventSource.ts — Custom hook managing EventSource lifecycle (backoff, visibility, reconnect)
│   ├── recentFilesStore.ts — Recent files list (server-synced + localStorage cache, max 20, dedup by vaultId+path)
│   ├── favoritesStore.ts — Bookmarks per vault (server-synced + localStorage cache, max 50 across all types, path tracking on rename/delete). Four bookmark types (file/heading/block/search) share one entry shape discriminated by `type` (absent = legacy 'file'); `id` (not `path`) is the primary key for reorder/label/removeById since `path` is no longer unique once entries can share it (heading/block bookmarks on the same file) or be empty (search). `order` field drives display order (lazy-migrated for pre-existing entries on first read, idempotently)
│   ├── snippetStore.ts   — CSS snippet action-creator functions `(apiClient, vaultId, ...)` — not a module-level singleton like favoritesStore.ts, since snippets are only managed from one place (Settings) and gain nothing from hidden shared state
│   ├── dailyNoteService.ts — Daily note open/create logic (YYYY-MM-DD.md, template from vault config); `openOrCreate()` takes an optional `dateStr` (defaults to today) and `offsetDateString()` shifts one by N days via local-calendar arithmetic (DST-safe) — backs `daily-notes:goto-next/-prev`
│   ├── keybindingsStore.ts — Configurable keyboard shortcuts (server-synced, defaults + user overrides, matchesShortcut(), formatShortcut()); includes `slatebase:navigate-back`/`-forward` (Alt+ArrowLeft/Right — the `event.key` form, not `Left`/`Right`), `slatebase:open-quick-switcher` (Mod+O), `slatebase:next-tab`/`previous-tab` (Ctrl+Shift+]/Ctrl+Shift+[ — Ctrl+Tab is reserved by the browser)
│   ├── preferenceSync.ts — Shared bookkeeping for the per-user preference stores that mirror `data/users/<userId>-preferences.json` (keybindings, favorites, recentFiles, userSettingsStore): `hasSyncedBefore()`/`markSyncedBefore()`/`clearSyncedBefore()` (localStorage-backed first-sync marker per store, distinguishes "server has never stored anything" from "user emptied it" — before first sync the local cache seeds the server, after it the server is authoritative even when empty, fixing an older-device-resurrects-deleted-entries bug) and `reportSyncFailure()`/`reportSyncSuccess()` (toasts only on the working→failing transition, not per debounced attempt). `vaultSettingsStore` only reuses the failure-toast half — it has server-always-wins semantics with no migration seed, so it doesn't need the marker
│   ├── userSettingsStore.ts — Account-wide UI settings (status bar visibility + per-item visibility, toolbar prefs, `explorerFollowActiveFile`), server-backed via `PATCH /users/me/ui-settings` → `data/users/<id>-preferences.json`'s `uiSettings` field. `useSyncExternalStore` module store: localStorage cache for synchronous first paint, 800ms-debounced patch carrying only changed fields (two controls saved in quick succession can't clobber each other), `initialize()` seeds the server from a pre-migration local cache exactly once (see preferenceSync.ts). Was one flat localStorage value per device; now follows the account. `refreshFromServer()` handles the SSE `preferences:change` event from another of the same user's sessions
│   ├── vaultAppConfigStore.ts — The open vault's `.obsidian/app.json` (Obsidian's main vault settings), same for everyone who opens the vault: defaults merged with the file, unknown keys kept for `vault.getConfig()`, optimistic writes that roll back and reject when refused (no write access), `setActiveVault()`/`refreshAppConfig()` with a generation counter so a slow response of an earlier vault cannot win. Mounted via `AppConfigLifecycle` (re-reads on `vault:change` for the file; unmounting it at logout drops the snapshot and the decrypted keychain caches). A refused write rolls back per key, so two quick failed changes cannot leave a value that was never saved. Replaces the per-user line numbers / readable line length / spellcheck flags
│   ├── vaultSettingsStore.ts — Settings scoped to one user *and* one vault (spellcheck language, dictation language, zoom, graph config, both panel layouts) — personal reading preferences, not vault content, but worth remembering per vault (a code vault and a prose vault want different answers). Same shape as `userSettingsStore` plus an `activeVaultId` dimension: `setActiveVault()` shows the new vault's cached settings immediately, then overwrites with the server copy once fetched (no migration seed here, unlike `userSettingsStore` — these values were never vault-keyed locally, so a stale browser copy carries nothing the server lacks). Deliberately not in the settings panel — every one of these is reached through a context menu or the command palette
│   ├── workspaceStore.ts — Workspace UI state persistence (tabs, expanded folders, panel sizes/visibility, debounced localStorage, per-vault tab memory); a `storage`-event listener adopts writes from other browser tabs, except while this tab has a pending debounced write of its own. `PersistedTab.pinned` validates leniently (defaults `false` instead of invalidating the whole blob on old persisted state) since it was added after the initial schema. Still carries an `explorerFollowActiveFile` field in its type/defaults/validation, but that toggle's actual read/write path moved to `userSettingsStore` (account-wide) — App.tsx reads `useUiSettings().explorerFollowActiveFile`, nothing reads or writes this copy any more. Also an optional content-free `paneTree` field (Split Panes Phase 4): leniently validated via `parsePersistedPaneTree`, so an unusable tree is dropped without invalidating the rest; the legacy flat `tabs` stay as the migration source
│   ├── vaultStatisticsCache.ts — Client-side vault statistics cache (invalidate on vault:change SSE)
│   └── toolbarStore.ts   — Toolbar (Werkzeugleiste) preferences: visible, docking `position` (left/right), button `order`, `hidden` ids, per-id colour overrides. Thin wrapper over `userSettingsStore.toolbar` (account-wide) — keeps the pure ordering helpers (`resolveOrder()`/`mergeOrder()`, which keep a saved customisation from silently dropping a newly added button or forgetting a hidden/not-currently-loaded one) and the intent-level API here, so none of its call sites (SidebarToolbar, toolbar-context-menu.ts, core-commands-app.ts) needed to change. Built-ins and plugin ribbon icons (`plugin:<pluginId>:<title>` ids) share one preference set
│   ├── settingsState.ts      — Settings reducer + types (categories, sections, nav state)
│   ├── settingsRegistry.ts   — ISettingsRegistry, section definitions
│   ├── settingsPersistence.ts — sessionStorage serialize/validate
│   ├── settingsContext.ts    — SettingsProvider + useSettingsContext hook
│   ├── settingsLabels.ts     — SECTION_LABELS/CATEGORY_LABELS (single source for sidebar nav + content heading, was duplicated — and had drifted — across SettingsNavList.tsx/SettingsContent.tsx)
│   ├── canvasState.ts        — Canvas reducer + types (document, viewport, selection, undo/redo stacks, dirty)
│   ├── canvasContext.ts      — CanvasProvider + useCanvasContext hook (parse, autosave, save)
│   ├── realtimePresenceBridge.ts — Module-level bridge: SSE presence events → PresenceState
├── i18n/
│   ├── index.ts          — I18nProvider + useTranslation hook: locale from user profile (fallback to browser detection pre-login), dot-path key resolution against the DE/EN objects with German fallback on missing keys, `{param}` interpolation
│   ├── de.ts             — German translation strings (default locale, source of truth for `TranslationKey` type)
│   └── en.ts             — English translation strings (must mirror de.ts's structure)
├── hooks/
│   ├── keybindingsStore.ts — The open vault's key bindings from `.obsidian/hotkeys.json` (Obsidian's format; Obsidian command IDs via `OBSIDIAN_COMMAND_ALIASES`): defaults give way to the file, several shortcuts per command, debounced writes kept per vault and retried, take-over of the old per-user list once per vault. Read by `useGlobalShortcuts`, `useRegistryHotkeys` and `app.hotkeyManager`; mounted via `HotkeysLifecycle`
│   ├── workspacesStore.ts — The open vault's saved layouts from `.obsidian/workspaces.json`: Obsidian layout (`main`) plus a `slatebase` snapshot, ordered writes, take-over of the per-user list from the server once per vault; mounted via `WorkspacesLifecycle`
│   ├── obsidianLayout.ts — Pane tree ↔ Obsidian layout tree (split/tabs/leaf) for workspaces.json; skips and counts what Slatebase cannot show
│   ├── useLineNumbers.ts — Editor gutter line numbers, thin wrapper over `vaultAppConfigStore` (`showLineNumber` in the vault's app.json). Reached via the editor context menu and Settings → Vault → Editor und Dateien
│   ├── useResize.ts      — Mouse-driven panel resize hook (width, min, max, side)
│   ├── useDropZone.ts    — External-file drag-and-drop hook (drag counter, size/count validation, toast errors). Only reacts to drags carrying OS files (`dataTransfer.types` contains `'Files'`) — internal drags (explorer node, tab, toolbar button) carry custom MIME types only and must not light up the drop overlay. A capture-phase `drop`/`dragend` listener on `window` clears a stuck highlight when the drop never reaches this hook's handler (an inner handler stopped propagation, or the user released outside the zone)
│   ├── useStatusBar.ts   — Status bar visibility toggle — global on/off, gates everything below; thin wrapper over `userSettingsStore` (account-wide, was a flat localStorage value)
│   ├── useStatusBarItemVisibility.ts — Per-built-in-item visibility toggle, keyed by item id in `userSettingsStore`'s `statusBarItems` map (was `slatebase:statusBarItem:<itemId>` localStorage entries)
│   ├── useMediaQuery.ts  — `useMediaQuery(query)` and `useBreakpoint()` (`mobile` < 768 px, `tablet` 768–1024 px, `desktop`) via `useSyncExternalStore`; `BREAKPOINTS`/`BREAKPOINT_QUERIES` are the one JS reference for the numbers documented at the top of `App.css`. `AppContent` uses it for the drawer layout; the settings panel and tables use CSS container/media queries instead
│   ├── useKeyboardViewport.ts — publishes the on-screen keyboard height as `--keyboard-inset` on `<html>` (padding of `.app`) and keeps the editor caret visible
│   ├── useWordStats.ts   — Word/character count (+ selection) for the active file. Polls `getActiveEditorView()` (300ms) rather than subscribing to CM6 transactions directly — no reactive content/selection stream exists without extending the core editor's extension pipeline
│   ├── useCursorPosition.ts — Cursor line/column (100ms poll, same rationale as useWordStats.ts) + `goToLine()` helper
│   ├── useLinkCounts.ts       — Subscribes to the counts published via `state/linkCountsBridge.ts`
│   ├── useVaultPluginChanges.ts — Calls back (debounced) when `vault:change` reports a change to the plugin list or `community-plugins.json`; `data.json` is ignored. Refreshes what is shown only — never reloads a running plugin
│   ├── useVersionInfo.ts — Server version info hook (installed vs. latest, GitHub API check)
│   ├── useGlobalShortcuts.ts — App-wide keyboard shortcuts (vault search, mode toggle, settings panel, daily note, navigate back/forward); extracted from AppContent. Next/previous tab is registered in `CommandPaletteContainer.tsx` instead — it needs `commandRegistry` from `usePluginContext()`, unreachable from this hook (see App.tsx note)
│   ├── useWorkspaceRestore.ts — Session-persistence lifecycle: restores vault/pane-tree layout from workspaceStore on mount, persists changes back; extracted from AppContent. `getInitialPaneTree()` (module-level) seeds `PaneTreeProvider`'s `initialTree` synchronously before first render — an explicit persisted `paneTree` wins, else the legacy flat `tabs` blob is migrated into a single pane. Per-pane tab content is fetched post-mount via `PANE_TAB_ACTION` with a `cancelled` guard
│   ├── usePaginatedResource.ts — Shared list-loading state machine (page/loading/error, loadPage/reload) for admin list pages
│   ├── useFocusTrap.ts    — Reusable focus trap hook (Tab cycling, Escape callback, focus return to trigger element)
│   ├── useReadableLineLength.ts — Constrains the editor to a readable measure, thin wrapper over `vaultSettingsStore` (per user *and* vault, default enabled); backs `toggle-readable-line-length`, consumed by EditMode.tsx → CodeMirrorEditor.tsx
│   ├── useCompanionSettings.ts — Companion settings of the active vault, thin wrapper over `vaultSettingsStore` (`companion` field, per user *and* vault); `mergeCompanionSettings()` merges a partial change one nesting level deep and normalizes, the whole object is written
│   ├── useSpellcheck.ts   — Spellcheck on/off + dictionary language, thin wrapper over `vaultSettingsStore` (per user *and* vault; default: on, German). Backs `toggle-spellcheck` and `spellcheck-language-de`/`-en`, consumed by EditMode.tsx → CodeMirrorEditor.tsx; the actual checking happens in `editor/spellcheck/` — see there
│   ├── useTranscriptionLanguage.ts — Dictation language ('auto'/'de'/'en') + "save audio attachment" preference, thin wrapper over `vaultSettingsStore` (per user *and* vault); non-React getters `getTranscriptionLanguage()`/`getSaveAudioAttachment()` for the command handler
│   └── useReleaseNotes.ts — Fetches the last 5 GitHub releases (tag/name/body/htmlUrl) lazily (only while the Release Notes modal is open), 10s timeout, silent failure — same fetch pattern as useVersionInfo.ts
├── components/
│   ├── SlatebaseLogo.tsx — SVG logo component
│   ├── StatusBar.tsx     — Bottom status bar (clock, vault name, word/char count, cursor position with "go to line" popover, extensible plugin items — each built-in item independently togglable). Plugin items are diff-synced into the DOM (only added/removed elements touched, never a full `innerHTML = ''` + rebuild) so a plugin mutating its own element in place never gets torn out and flickers
│   ├── SnippetLifecycle.tsx — Renders nothing; applies a vault's enabled CSS snippets on open and swaps them for the new vault's on switch. Mounted once near the app root (reacts to `state.selectedVaultId` via useAppContext) — same "self-contained, context-only, no prop drilling" pattern as StatusBar's VaultNameItem
│   ├── ThemeLifecycle.tsx — Renders nothing; applies the vault's active Obsidian theme on open and vault switch and re-reads it on `vault:change` for `.obsidian/appearance.json` / `.obsidian/themes/**`. A failed request keeps the applied theme (unknown is not gone); only `THEME_NOT_FOUND` or no selection removes it
│   ├── StatusBar.css     — Status bar styles (Design Tokens)
│   ├── UserMenu.tsx      — User avatar and dropdown menu (navigation, import/export, admin); renders the avatar via the shared `UserAvatar`
│   ├── UserAvatar.tsx    — Single avatar render path (image/dicebear/url data → `<img>`, else coloured initials tile). Shared by UserMenu, the ProfilePage AvatarEditor preview and any later site, so they cannot drift; size via a `--user-avatar-size` CSS var. Pure helpers (`getInitials`, deterministic `colorFromName`, WCAG `readableTextColor`) live in `userAvatarUtils.ts` (DOM-free, unit-tested)
│   ├── AvatarEditor.tsx  — Configurable-avatar editor in the profile: `radiogroup` type switcher (initials/dicebear/image/url), live preview (`UserAvatar`), initials colour palette + hex, DiceBear gallery grid (styles × stable seeds from `utils/dicebear.ts`, third-party hint), image upload button + dropzone + clipboard paste (client-side downscale via `utils/imageResize.ts`). Controlled: owns no persistence, the ProfilePage form sends `avatarType` + the four fields in the PATCH
│   ├── ErrorBoundary.tsx — React Error Boundary (fallback UI, reset button)
│   ├── ErrorBoundary.css — ErrorBoundary fallback styles
│   ├── SidebarToolbar.tsx — Customisable vertical toolbar, dockable left/right of the editor pane (`toolbarStore.position`); built-in buttons and plugin ribbon icons (`PluginRibbonGlyph`) are normalized into one `ToolbarItem` shape (`buildEntries`) so ordering/hiding/colouring/drag-reorder and both context menus (`toolbar-context-menu.ts`) treat them identically
│   ├── SidebarToolbar.test.tsx — Unit tests for SidebarToolbar
│   ├── toolbar-context-menu.ts — Builds the toolbar's two right-click menus (background: per-button visibility/docking side/reset/hide-bar; button: hide/move/colour, with a toolbar submenu repeated at the bottom for a densely packed bar with no empty background to click)
│   ├── tab-context-menu.ts    — Builds the tab strip's right-click menu (close/close others/close right, pin, reveal in explorer, rename, delete), reusing `state/fileNavigation.ts` for the explorer-backed operations
│   ├── FileExplorer.tsx  — Unified multi-vault explorer (all vaults as expandable root entries, lazy-loading, DnD, context menu, favorites, statistics tooltip)
│   ├── file-explorer/
│   │   ├── index.ts      — Barrel export (TreeNode, shared types)
│   │   ├── types.ts      — DragState, ExternalDropState, ContextMenuState, InlineInputState
│   │   └── TreeNode.tsx  — Recursive tree node renderer (directory/file, drag/drop, inline input, favorites)
│   ├── ContextMenu.tsx   — Generic positioned overlay menu (fixed positioning, keyboard nav, portal); `ContextMenuItem.keepOpen` skips the close-on-activate for items meant to be toggled repeatedly in one pass (toolbar button visibility checkboxes)
│   ├── ContextMenu.css   — ContextMenu styles
│   ├── DropZone.tsx      — File drag-and-drop wrapper (visual overlay, validation, upload)
│   ├── DropZone.css      — DropZone styles
│   ├── TrashView.tsx     — Papierkorb view (list, restore, permanent delete with confirmation)
│   ├── TrashView.css     — TrashView styles
│   ├── VersionBrowser.tsx — File version browser (version list, inline diff, restore)
│   ├── VersionBrowser.css — VersionBrowser styles
│   ├── TemplateSelector.tsx — Two-step modal (template selection → filename input) for `mode: 'create'` (default). `mode: 'insert'` stops after selection and hands the rendered text (via `templatePlaceholders.ts`) to `onInsertContent` instead of creating a file — backs the `insert-template` command ("Vorlage einfügen") that drops a template into the already-open note
│   ├── TemplateSelector.css — TemplateSelector styles
│   ├── SearchPanel.tsx   — Vault-wide search + replace panel (replaces FileExplorer when open, debounced search, result navigation, operator syntax highlighting + autocomplete)
│   ├── SearchPanel.css   — SearchPanel styles with design tokens (incl. highlight layer, autocomplete dropdown, operator help popover)
│   ├── search-operator-highlight.ts — Client-side search operator highlighting (mirrors backend query-parser regex, produces HighlightedSegment[] for shadow-layer rendering)
│   ├── search-operator-highlight.test.ts — Unit tests for search operator highlighting
│   ├── SearchOperatorHelp.tsx — Popover with search operator syntax table and examples
│   ├── TabBar.tsx        — Unified horizontal tab strip: settings-page tabs (not draggable) + file tabs (draggable/reorderable) in one row; pinned tabs show a persistent pin icon instead of a close button (`workspace:toggle-pin`), pin/unpin also in `tab-context-menu.ts`
│   ├── InfoModal.tsx     — Shared overlay/focus-trapped-panel/header/close-button/scrollable-body chrome for simple read-only info dialogs, so Debug Info and Release Notes don't duplicate the same markup (modeled on PluginDetailPanel's overlay/panel structure)
│   ├── InfoModal.css     — InfoModal styles
│   ├── DebugInfoModal.tsx — `app:show-debug-info`: version/browser/platform/active-vault dump with copy-to-clipboard, in an InfoModal
│   ├── DebugInfoModal.test.tsx — Unit tests for DebugInfoModal
│   ├── ReleaseNotesModal.tsx — `app:show-release-notes`: last 5 GitHub releases (via useReleaseNotes), bodies rendered through simpleMarkdownToHtml, in an InfoModal
│   ├── ReleaseNotesModal.test.tsx — Unit tests for ReleaseNotesModal
│   ├── NavigationControls.tsx — Back/forward buttons for the navigation history, disabled when the respective stack is empty
│   ├── Breadcrumb.tsx    — Active file's folder path as clickable segments (vault name → folders → filename); collapses middle segments into a "…" dropdown past 2 visible folders; hidden for non-file tabs (graph, plugin views). Renders the three-mode editor switcher (Source · Live Preview · Reading) at its right end via `BreadcrumbModeSwitcher` when passed `mode`+`onModeChange` — this replaced the per-tab mode button in `TabBar.tsx`
│   ├── TabContent.tsx    — Tab content orchestrator: `mode === 'source'`/`'live-preview'` → `EditMode` (CM6), `mode === 'reading'` → read-only `ViewMode` (same renderer as note embeds/hover preview), plus Binary/Canvas/Base/graph/plugin branches; wires upload + image paste + versions. Plugin file views (Kanban) render only in `reading`
│   ├── panes/                    — Split-pane rendering layer (presentational; the pane tree lives in `state/paneTreeState.ts`)
│   │   ├── PaneTreeView.tsx      — Recursive tree renderer; a `renderPane` callback injects each pane's actual content (its own `PaneTabProvider` + `TabBar` + `TabContent`), so this stays integration-agnostic and testable. Renders four edge-drop zones per pane → `SPLIT_PANE_WITH_TAB`
│   │   ├── StackedTabs.tsx       — Stacked tabs of one pane (toggle via `TOGGLE_PANE_STACKED`, pane menu, `workspace:toggle-stacked-tabs`): every tab is an open column (vertical title strip + content), Obsidian-style; each column gets its own tab context presenting its tab as active so the unchanged `TabContent` renders it; columns are `position: sticky` so scrolled-away ones pile up at the edges; working in a column activates its tab
│   │   ├── PaneSplitHandle.tsx   — Resize handle between two children (`useResize`, `role="separator"`, aria-value*, arrow keys); reads axis length lazily at drag start (not during render)
│   │   ├── panes.css             — Ratio layout, active-pane marker (Design Tokens), edge-drop zones
│   │   ├── pane-focus-direction.ts — `findPaneInDirection()` — pure geometry: given every pane's live DOM rect and the active pane, pick the neighbour a `editor:focus-left/right/top/bottom` command moves to (tree shape alone is ambiguous once splits nest). Prefers a cross-axis-aligned neighbour, nearest centre wins. Backs the directional pane-focus commands (wired in `CommandPaletteContainer` via `onFocusPaneDirection`, reading `.pane-leaf[data-pane-id]` rects)
│   │   ├── pane-focus-direction.test.ts — Unit tests for directional focus (side-by-side, stacked, alignment preference, no-neighbour, single pane)
│   │   └── PaneTreeView.test.tsx — Rendering, click-focus, keyboard resize, edge-drop dispatch
│   ├── TabContent.css    — TabContent styles (empty/loading/error/content states, design tokens)
│   ├── EditMode.tsx      — CodeMirror editor host: auto-save (1.5s debounce, flushed rather than cancelled on unmount, on every `tabId` change, and on `pagehide`/`visibilitychange` — the component stays mounted across tabs, so a pending timer would otherwise fire against the *new* tab's `onSave`) + undo/redo + line numbers + image paste + DnD + read-only banner + editor command event listener (slatebase:editor-command). No native formatting toolbar — formatting runs through the Command Palette or an Obsidian-compatible plugin toolbar (Editing Toolbar); `livePreviewMode` is a required prop driven by the tab mode
│   ├── ViewMode.tsx      — Markdown renderer (remark + highlight.js + Obsidian plugins)
│   ├── diagram-renderer.ts — Shared ```mermaid rendering with Pele (as Obsidian 1.15): `renderDiagram()` (lazy `pele/lazy`, `mountAsync`, zoom/pan with i18n labels, DOMPurify `sanitize` hook, link schemes http/https/mailto/obsidian), `handleDiagramLinkClick()` (`obsidian://` → deep link / protocol action, web links in a new tab). Used by MermaidRenderer and the Live Preview `MermaidWidget`
│   ├── diagram-renderer.test.ts — Real-Pele tests: mount, parse error, javascript: link blocked, HTML label as text, sanitizer, link routing
│   ├── MermaidRenderer.tsx — Reading-view wrapper around `renderDiagram()` (loading/rendered/error/load-failed; colours via `--pele-*` CSS variables, no re-render on theme switch)
│   ├── MermaidRenderer.test.tsx — Unit tests for MermaidRenderer (real Pele in jsdom)
│   ├── MathRenderer.tsx  — LaTeX math renderer (KaTeX, lazy-loaded, 5-state machine: loading/rendered/error/timeout/load-failed)
│   ├── katex-loader.ts   — KaTeX lazy-loader (module-level cached promise, CSS injection, renderMathToString helper, MATH_RENDER_TIMEOUT_MS=2000)
│   ├── BinaryViewer.tsx  — Binary file preview (images, PDF via PdfViewer, unsupported fallback)
│   ├── LoginPage.tsx     — Login with logo + card design
│   ├── ChangePasswordPage.tsx — Forced password change
│   ├── ProfilePage.tsx   — User profile settings (card layout)
│   ├── SessionsPage.tsx  — Session management
│   ├── MyVaultsPage.tsx  — User vault overview with inline sharing + transfer + delete
│   ├── VaultDeletionWorkflow.tsx — Guided vault deletion
│   ├── ChatPage.tsx      — Chat page (two-panel: conversation list + messages)
│   ├── ConversationList.tsx — Conversation list with leave/archive indicators
│   ├── MessageView.tsx   — Message display with pagination
│   ├── MessageInput.tsx  — Message input with validation + rate limit handling
│   ├── NewConversation.tsx — Create conversation dialog with user search
│   ├── ConfirmModal.tsx  — Reusable confirmation modal
│   ├── HoverPreview.tsx  — Hover preview popover for internal links (hover-link bus, plugin compat). Renders the previewed note's frontmatter via `HoverPreviewProperties` as an editable block above the body (frontmatter stripped from the body so it isn't shown twice); editing is gated on write access + a non-truncated preview (`MAX_PREVIEW_CHARS`), since saving a truncated note back would lose content
│   ├── HoverPreviewProperties.tsx — Editable frontmatter block for the hover preview (Obsidian 1.9.10 "property editor in page preview" parity). Reuses the shared `PropertiesEditor`; since the previewed note is a different read-only file, commits rewrite its frontmatter via `applyFrontmatterChange()` + `apiClient.saveFile()` and hand the new content up via `onContentChange`, rather than dispatching into a CM6 view like the in-document FrontmatterWidget
│   ├── HoverPreview.css  — HoverPreview styles
│   ├── hover-preview-position.ts — Pure geometry positioning logic for hover preview popover
│   ├── GlobalTooltip.tsx — Renders a visible tooltip for any element carrying an `aria-label` (Obsidian's tooltip mechanism — plugins and our own `setTooltip()` just set the attribute and expect a bubble; browsers only do that for `title`). Mounted once near the root, independent of vault/auth state
│   ├── GlobalContextMenuFallback.tsx — Suppresses the browser's native context menu on every surface not already covered by a feature-specific menu. Sits on `document`, so it only runs for right-clicks no other handler called `preventDefault()` on
│   ├── GlobalTooltip.css — GlobalTooltip styles
│   ├── global-tooltip-position.ts — Pure geometry for placing the tooltip (viewport-edge flipping), testable without a browser layout
│   ├── VaultSharing.tsx  — Vault sharing component (share list, add/revoke permissions)
│   ├── GraphView.tsx     — Knowledge graph SVG visualization (d3-force, zoom/pan/drag/search, config-driven colors/layout, tag/property nodes). Optional `localGraphCenterPath` prop renders a Lokaler_Graph: full graph data filtered client-side to the center note's N-hop neighborhood (local-graph-utils.ts), no separate endpoint. Hop-radius stepper, center highlight, live-refresh, dedicated error state when the center note is deleted
│   ├── GraphView.test.tsx — Unit tests for local-graph filtering/rendering behavior
│   ├── local-graph-utils.ts — filterToNeighborhood() — pure BFS filter of GraphData to a center node's N-hop neighborhood (undirected edges)
│   ├── local-graph-utils.test.ts — Unit tests for filterToNeighborhood
│   ├── graph-utils.ts    — Pure graph utility functions (truncateLabel, clampZoom, computeNodeSize, filterNodes)
│   ├── graph-config.ts   — GraphConfig interfaces + localStorage persistence (colors, layout, node toggles, localGraph.hops)
│   ├── graph-config.test.ts — Unit tests for GraphConfig
│   ├── GraphSettingsPanel.tsx — Collapsible graph settings (color pickers, sliders, toggles, property multi-select, reset)
│   ├── GraphSettingsPanel.css — GraphSettingsPanel styles
│   ├── GraphSettingsPanel.test.tsx — Unit tests for GraphSettingsPanel
│   ├── canvas/
│   │   ├── CanvasView.tsx        — Main container (viewport zoom/pan, keyboard shortcuts, context menus, DnD, edit-mode orchestration)
│   │   ├── CanvasView.css        — All canvas styles (nodes, edges, editors, file-search dropdown, design tokens)
│   │   ├── TextNodeRenderer.tsx  — Markdown text node (inline edit, rAF-focus, drag/resize)
│   │   ├── FileNodeRenderer.tsx  — File node (image/MD/PDF preview, content vs. path edit, vault-wide file-path search dropdown)
│   │   ├── LinkNodeRenderer.tsx  — External URL node (iframe preview interactive when selected, edit URL)
│   │   ├── GroupNodeRenderer.tsx — Group/container node
│   │   ├── EdgeRenderer.tsx      — Bézier edges with arrowheads, labels, selection
│   │   ├── CanvasContextMenu.tsx — Node/background context menu (edit, edit-file-path for MD files, add nodes, color, delete)
│   │   ├── EdgeContextMenu.tsx   — Edge context menu (label, arrow toggles, delete)
│   │   ├── CanvasToolbar.tsx     — Toolbar (add nodes, zoom, fit, grid, minimap, undo/redo, visual/source mode)
│   │   ├── CanvasMinimap.tsx     — Minimap overview with click-to-navigate
│   │   ├── CanvasSourceView.tsx  — Raw JSON source editor with apply
│   │   ├── ResizeHandles.tsx     — 8-direction resize handles
│   │   ├── NodeAnchors.tsx       — Edge-creation anchor points
│   │   ├── useNodeDrag.ts        — Node drag hook (single + multi-select, stopPropagation)
│   │   ├── useNodeResize.ts      — Node resize hook (min size enforcement)
│   │   ├── useViewportCulling.ts — Viewport culling for off-screen nodes
│   │   ├── touch-gestures.ts     — Pure geometry for pinch-zoom and two-finger pan (`startPinch`/`pinchViewport`, same zoom clamps as the wheel); `CanvasView` tracks touch pointers that start on the background, nodes/handles/anchors drag via pointer events (`touch-action: none`)
│   │   ├── canvas-utils.ts       — generateCanvasId, getCanvasColorClass
│   │   └── markdown-render.tsx   — renderSimpleMarkdown for node previews
│   ├── calendar/                 — Calendar view (tab `__view::calendar`, feature `calendar`): `calendarMath.ts` (pure: Monday weeks, six-week month grid, view windows, per-day grouping, side-by-side column layout of overlapping events, typed-date parser), `calendarFormat.ts` (Intl texts), `CalendarView.tsx` (state derived from vault/window/calendar keys, AbortController, keys ←/→/T/D/W/M/Y), `TimeGrid.tsx` (day + week), `MonthView.tsx`, `YearView.tsx`, `QuickNavigator.tsx`, `CalendarSidebar.tsx`, `EventDialog.tsx` (plain text, focus trap), `CalendarOAuthCallbackPage.tsx`. Event colours only tint a surface (`--cal-color`), text stays `--text-primary`
│   ├── bases/                    — Bases table UI (feature `bases`); routed from `TabContent.tsx` for `.base` files
│   │   ├── BasesView.tsx         — Container: parse → query → render table / raw-source toggle, error state, `vault:change` live-refresh, cell-commit (frontmatter save), sort write-back
│   │   ├── BasesTableView.tsx    — Sortable table: one row per note, property cells editable, formula columns evaluated client-side (read-only)
│   │   ├── base-filter-tree.ts   — Pure helpers to rearrange a filter tree: `moveFilterNode`/`nudgeFilterNode` (reorder inside a group), `moveFilterBetweenScopes` ("this view" ↔ "all views"). Used by `BasesFilterEditor` (pointer-event drag on the grip (mouse, pen and touch), plus ↑/↓ buttons as keyboard path; the raw-expression mode follows a row when it is moved, and a ⇄ scope-move button per row; none of it while read-only)
│   │   ├── base-folder-move.ts   — Kanban grouped by `file.folder` (Obsidian 1.14.2): `folderMoveTarget()` computes the new path; `BasesView.handleMoveCard` then calls `apiClient.moveContent` instead of writing frontmatter, re-queries, refreshes the tree and reports `onNoteMoved(old, new)` to the host (`TabContent` re-points open tabs, favorites and shares), the root column is labelled `(Wurzel)`, and the per-column "+" creates the note in that folder (`addItem({}, folder)` in `BasesView`)
│   │   ├── BasesKanbanView.tsx   — Cards/Kanban view (`type: kanban`, or `type: cards` with `groupBy` as stacked rows): groups rows into collapsible columns by `view.groupBy`, cards link to their note and show other columns as chips and an optional cover (`CardCover.tsx`); `cardSize` is the column/card width; drag-between-columns rewrites the groupBy property
│   │   ├── CardCover.tsx         — `useCardCovers()`: shared cover-image resolution (attachment link, URL, `#hex`; `imageFit`, `imageAspectRatio`) used by the gallery grid and the Kanban board
│   │   ├── BaseCell.tsx          — One cell: formula/`file.*` read-only, property editable via the Properties-editor controls (`useCommitOnUnmount` semantics inherited)
│   │   ├── base-cell-type.ts     — `inferCellType()` + `BaseCellType` (kept out of the component files for the react-refresh single-export rule)
│   │   ├── BasesSourceView.tsx   — Raw `.base` YAML editor (CanvasSourceView pattern)
│   │   ├── BasesView.css         — Styles (Design Tokens)
│   │   └── BasesTableView.test.tsx — Rendering, formula eval, sort toggle, note-open, empty state
│   ├── context-panel/            — Built-in Outline/Links/Tags/Properties view components only; layout and orchestration live in `side-panel/SidePanel.tsx`, since every built-in view can sit on either side panel
│   │   ├── OutlineView.tsx       — Document heading hierarchy (navigable)
│   │   ├── OutlineView.test.tsx
│   │   ├── OutlineView.css
│   │   ├── FootnotesView.tsx     — Lists the active document's footnotes (number, definition preview, ref count, orphan flag); click jumps to the first reference marker (`fnref-<id>`). Obsidian 1.9.10 "Footnotes" core-plugin sidebar-tab parity. Parses via `utils/extractFootnotes.ts`
│   │   ├── FootnotesView.css
│   │   ├── LinksView.tsx         — Forward links, backlinks, and Ungelinkte_Erwähnungen (three sections: resolved/unresolved forward+back links; unlinked mentions found via search + filtered against extractWikilinks/resolveWikilinkTarget, with a "Verlinken" action per entry)
│   │   ├── LinksView.test.tsx
│   │   ├── LinksView.css
│   │   ├── TagsView.tsx          — Vault-wide tags, grouped via `utils/tagTree.ts` into the hierarchy nested tag names describe (`#Rezepte/Hauptspeise` collapses under a `Rezepte` branch); branches start collapsed, clicking a leaf expands its file list, clicking a file opens it. A branch with no notes of its own (`Rezepte` when only the nested tag exists) has no file list — its row toggles the branch instead
│   │   ├── TagsView.test.tsx
│   │   ├── TagsView.css
│   │   ├── PropertiesOverview.tsx — Vault-wide list of every frontmatter property key in use, with occurrence count and type. A note's own frontmatter is edited inline in the note (FrontmatterWidget); this tab curates the vault's property *definitions*
│   │   ├── PropertiesOverview.test.tsx
│   │   ├── PropertiesOverview.css
│   │   ├── PropertiesEditor.tsx  — Interactive typed frontmatter editor: type resolution (registry > well-known keys > inference), typed controls per property, add/delete/commit. The inline key rename commits on blur *and* on unmount (`useCommitOnUnmount`), for the same reason as the value controls
│   │   ├── PropertiesEditor.css
│   │   ├── property-controls/   — Individual type-aware input controls for the Properties Editor
│   │   │   ├── index.ts          — Barrel export
│   │   │   ├── useCommitOnUnmount.ts — Commits a still-open inline edit when a control unmounts. React fires no blur on unmount, and unmounting mid-edit is routine here: every commit rewrites the frontmatter block, which tears down and rebuilds the whole properties editor (FrontmatterWidget), as does toggling Live Preview. Reads `flush` from a ref (so the cleanup commits the *latest* draft) and defers by a microtask (unmount can happen inside a CM6 update or React commit, where dispatching is re-entrant). Callers guard `flush` with a settled-*ref* — not state, which would not have re-rendered before the unmount
│   │   │   ├── TextPropertyControl.tsx — Click-to-edit text input (Enter/Blur commit, Escape cancel, plus `useCommitOnUnmount` for the blur that never comes)
│   │   │   ├── NumberPropertyControl.tsx — Numeric input with parseFloat validation; same draft/commit lifecycle as the text control
│   │   │   ├── DatePropertyControl.tsx — Native date/datetime-local picker; local-draft-until-blur/Enter like the text/number controls, because a native date input fires `change` once per completed segment (year, month, day) and a commit remounts the whole properties editor — committing on every `change` would destroy the field mid-entry after the first segment; the draft is likewise flushed via `useCommitOnUnmount`
│   │   │   ├── CheckboxPropertyControl.tsx — Toggle for boolean values
│   │   │   ├── ListPropertyControl.tsx — Chip editor with add/remove and optional autocomplete suggestions
│   │   │   └── property-controls.css — Shared styles for all property controls
│   │   └── utils/
│   │       ├── extractHeadings.ts — Heading extraction from markdown
│   │       ├── extractFootnotes.ts — Footnote extraction (regex port of plugins/footnote/plugin.ts's MDAST numbering: reference-order numbering, orphan definitions flagged, fenced-code skipped) for FootnotesView
│   │       ├── parseFrontmatter.ts — YAML frontmatter parsing
│   │       ├── tagTree.ts    — buildTagTree(): groups a flat TagEntry[] into the hierarchy nested tag names (`Rezepte/Hauptspeise`) describe, sorted alphabetically at every level. `totalCount` per node counts distinct notes in the whole subtree (not summed child counts — a note tagged both parent and child is one note, matching what a click's file list shows); falls back to summing when a `TagEntry` has no `files` list
│   │       └── tagTree.test.ts — Unit tests for tagTree
│   ├── side-panel/               — Unified left/right side-panel shell (layout only — document content lives in `context-panel/` + `documentPanelData.ts`)
│   │   ├── SidePanel.tsx         — Single shared implementation for both panels; `side` prop only selects which `PanelContext` instance, plugin view source, and CSS look applies — every built-in/plugin view can move freely between sides
│   │   ├── SidePanel.css
│   │   ├── PanelTabBar.tsx       — Tab bar with Drag & Drop reordering + split detection
│   │   ├── PanelTabBar.test.tsx
│   │   ├── PanelTabBar.css
│   │   ├── PanelSplitContainer.tsx — Vertically stacked split sections with resize handles, each with its own PanelTabBar
│   │   ├── PanelSplitContainer.css
│   │   └── utils/
│   │       ├── persistence.ts    — Panel-layout persistence for both panels, `savePanelLayout(panel: 'sidebar' | 'context', layout)`/`loadPanelLayout(panel)`; stores the layout in the active vault's `sidebarPanel`/`contextPanel` field via `vaultSettingsStore`
│   │       └── persistence.test.ts
│   ├── settings/
│   │   ├── ui/                    — Shared settings design-system primitives (all tabs render on top of these for a consistent look — card background/border/radius, button variants, label+control rows)
│   │   │   ├── SettingSection.tsx — Card container (optional title → h3, optional description, danger variant); `min-width:0` on itself and its body so a wide child (e.g. a table) scrolls inside the card instead of silently overflowing it
│   │   │   ├── SettingRow.tsx     — Label + control line (checkbox/input/etc.), optional hint text, `nested` indent variant for sub-options under a parent toggle
│   │   │   ├── Button.tsx         — `variant`: primary/secondary/danger/ghost, `size`: md/sm — the one button component every settings tab uses
│   │   │   ├── FeatureDisabledHint.tsx — Shared "feature is switched off" placeholder for settings sections behind a cold feature toggle
│   │   │   ├── SettingUI.css      — Styles for SettingSection + SettingRow
│   │   │   ├── Button.css         — Styles for Button
│   │   │   └── index.ts           — Barrel export
│   │   ├── SettingsPanel.tsx     — Unified settings overlay (Container Query, Ctrl+,, Escape/overlay close)
│   │   ├── SettingsPanel.css     — Settings panel styles (responsive layout, embedded table overrides); also sets `min-width:0` on `.settings-panel-content` — it's a row-flex item once the container query goes wide, and without this a wide tab (a table) grows the flex item past the modal instead of scrolling inside it
│   │   ├── SettingsSidebar.tsx   — Sidebar: search + nav list
│   │   ├── SettingsSearch.tsx    — Debounced search input (150ms)
│   │   ├── SettingsSearch.css    — Search styles
│   │   ├── SettingsNavList.tsx   — Category/section nav (keyboard nav, aria-current, disabled vault sections); labels from `state/settingsLabels.ts`
│   │   ├── SettingsNavList.css   — Nav list styles
│   │   ├── SettingsContent.tsx   — Section → Component mapping with focus management; heading from `state/settingsLabels.ts`
│   │   ├── AccountDeletionSection.tsx — Extracted account deletion form
│   │   ├── FeatureTogglesSection.tsx  — Feature toggle UI wrapped in one SettingSection card; single consumer of state/featureActions.ts + the global FeatureContext (also embedded by AdminConfigPage, which no longer duplicates the load/toggle logic itself)
│   │   ├── ServerRestartSection.tsx   — Server restart with confirmation
│   │   ├── VaultConfigSection.tsx     — Per-vault config split into two SettingSection cards — "Anzeige" ("Aktive Datei im Explorer verfolgen", client-only `workspaceStore.explorerFollowActiveFile`, applies instantly, no save button) and "Verzeichnisse" (templates dir, daily notes dir, attachments dir, server-persisted, save button)
│   │   ├── CssSnippetsSection.tsx      — Per-vault CSS snippets; sits under the Vault category because snippets are vault data (`<vault>/.obsidian/snippets/`), not account data
│   │   ├── ThemesSection.tsx           — Per-vault Obsidian themes (Vault category); tabs Installiert / Entdecken (store feature) / Importieren
│   │   ├── ThemeManager.tsx            — Theme list (radio selection, delete with ConfirmModal), external-host warning, one Style Settings hint plus an icon per theme with settings; applies the choice locally because `vault:change` excludes the acting user
│   │   ├── ThemeImport.tsx             — Import tab: theme.css (+ optional manifest.json) via file picker / drag & drop; checks for an existing theme right before saving
│   │   ├── themeImport.ts              — Pure import helpers (pick theme.css/manifest.json, derive a safe theme id, read manifest fields)
│   │   ├── CompanionSection.tsx        — Per-vault companion settings (creature, name, size, speed, behaviour while typing, reminders, exercises, quiet hours, word goal, reset); every control saves at once, number/time/name fields keep a draft and commit on blur/Enter/unmount. Lives under the Integrationen category, gated on `companion`
│   │   ├── GitSyncSection.tsx          — Per-vault git-sync: shared local branch + one or more remotes (URL, auth method, interval, SSH deploy key, sync-now, last-run line). Owner only, gated on the `git-sync` toggle
│   │   ├── EditorFilesSection.tsx      — Vault settings from `.obsidian/app.json`: attachment location (note folder / vault root / subfolder of the note / fixed folder; helpers in `attachmentPath.ts`), readable line length, line numbers, spellcheck on/off. Saves at once; read-only for collaborators with read access
│   │   ├── KeychainSection.tsx         — Vault keychain: list entry names (values masked, shown on request), add, replace, delete with confirmation; collaborators with read access see names only. Reloads the shared SecretStorage so running plugins see the change
│   │   ├── MailImportSection.tsx       — Per-vault IMAP mailboxes polled server-side and imported as Markdown notes (host/port/credentials, mailbox tree picker, target folder, interval, import-now). Owner only, gated on `mail-import`
│   │   ├── syncStatusFormat.ts         — Shared "last run" formatting for both sync sections (git-sync adds `conflict` to the result vocabulary) — one place instead of a verbatim copy in each
│   │   ├── KeybindingsSection.tsx     — Configurable keyboard shortcuts; one SettingSection card per category (table, inline recording, conflict detection)
│   │   ├── AppearanceSection.tsx      — Display preferences as two SettingSection cards: "Statusleiste" (global status bar toggle + one SettingRow per built-in item — clock/vault name/word stats/cursor position) and "CSS-Snippets" (embedded SnippetManager)
│   │   ├── SnippetManager.tsx         — CSS snippet list (name/enabled toggle/size), upload (.css file), "create new" (opens SnippetEditorModal on an empty snippet), delete with ConfirmModal
│   │   ├── SnippetManager.css         — SnippetManager + SnippetEditorModal styles
│   │   ├── SnippetEditorModal.tsx     — Embedded snippet content editor (plain textarea — a small settings dialog, not the main document editor); loads on mount unless `initialContent` is already known (skips the round-trip for newly created snippets)
│   │   └── WelcomeVaultSection.tsx    — On-demand tutorial vault creation (button, loading state, toast)
│   ├── AdminUsersPage.tsx — User administration; create form + user table each in a `settings/ui` SettingSection card, row actions as compact icon buttons (full-text would overflow the settings-modal-width table), delete confirmation via the shared ConfirmModal
│   ├── AdminVaultsPage.tsx — Admin: all vaults overview with delete
│   ├── AdminConfigPage.tsx — Server configuration (card-based layout)
│   ├── AdminAuditPage.tsx — Audit log viewer
│   ├── PluginManagementPage.tsx — Plugin list with activation toggle, compatibility, error display
│   ├── PluginUpload.tsx  — Plugin ZIP upload
│   ├── VersionCheckCard.tsx — Admin version check (installed vs. latest, GitHub API, update notification)
│   ├── CommandPalette.tsx — Modal command palette (search, execute, keyboard nav, Ctrl+P always active)
│   ├── QuickSwitcher.tsx — Fuzzy-open-by-name modal (Ctrl+O), structurally mirrors CommandPalette.tsx (overlay, useFocusTrap, Arrow/Enter/Escape) and reuses its `.command-palette-*` CSS classes; sources candidates via `collectFilesSorted()`, ranks via `fuzzyMatch()`, shows `recentFilesStore.getRecent()` for an empty query, offers "create new file" when nothing matches
│   ├── CommandPaletteContainer.tsx — Built-in commands (navigation, vault ops, editor formatting, view toggles) + plugin commands, Ctrl+P shortcut, CustomEvent bridge to EditMode. Also owns QuickSwitcher's open state and the next/previous-tab keyboard shortcut (both need `commandRegistry`/`usePluginContext()`, only reachable from inside `<PluginProvider>` — see App.tsx note) and wires `app:go-back`/`app:go-forward`/`switcher:open` to `useNavigationHistory()`; also owns DebugInfoModal/ReleaseNotesModal open state (`onOpenDebugInfo`/`onOpenReleaseNotes` handlers)
│   ├── RealtimeProvider.tsx — SSE event routing (chat, presence, vault:change, plugin-settings:change, toast, server events)
│   ├── ToastNotification.tsx — Toast notification system (module-level state, CSS transitions). `showToast()` returns the toast's id; `updateToastMessage(id, msg)`/`dismissToast(id)` target that specific toast — the Obsidian `Notice` compat shim's `setMessage()`/`hide()` need this to affect the toast they actually created, not just fire another `showToast()` blind. `duration: 0` suppresses auto-dismiss (Notice's "stays until closed"). `showToast()` also takes an optional `messageEl`: the Obsidian `Notice` shim passes its own element and `MountedNode` mounts that exact node, so a plugin building into `Notice.messageEl` after construction (progress lines, spinners) is writing to something on screen rather than a detached div
│   ├── ToastNotification.css — Toast notification styles
│   ├── ConnectionIndicator.tsx — SSE connection status indicator (connected/connecting/disconnected)
│   ├── DictationIndicator.tsx — Floating dictation status panel (subscribes to DictationController via useSyncExternalStore): recording (stop button, language picker, save-audio toggle), processing (wait hint), error (role="alert"). Mounted in App.tsx, gated on `voice-transcription`. `.css` uses design tokens + prefers-reduced-motion
│   ├── PluginViewPanel.tsx — Plugin view rendering (imperative DOM mount for plugin ItemViews)
│   ├── PluginRibbonIcon.tsx — Plugin ribbon icon buttons (SidebarToolbar, dockable left or right)
│   ├── McpTokensPage.tsx — MCP API token management UI (create, revoke, list)
│   ├── AdminLogsPage.tsx — Admin server log viewer (ring buffer)
│   ├── InlineInput.tsx   — Inline text input with confirm/cancel (used in file rename)
│   ├── plugin-store/
│   │   ├── index.ts              — Barrel export for plugin-store UI module
│   │   ├── types.ts              — Plugin store frontend types (CommunityPlugin, StoreState, etc.)
│   │   ├── PluginStoreBrowser.tsx — Main store browser (list, filters, install)
│   │   ├── PluginStoreBrowser.css — Plugin store browser styles
│   │   ├── PluginStoreCard.tsx   — Individual plugin card (name, description, downloads, install button)
│   │   ├── PluginStoreSearch.tsx — Search within plugin store (debounced, filter toggles)
│   │   ├── PluginStoreSearch.css — Plugin store search styles
│   │   ├── PluginDetailPanel.tsx — Plugin detail view (README, settings, compatibility info)
│   │   └── UpdateBanner.tsx      — Update notification banner (available updates count)
│   └── sidebar-panel/            — Built-in view components only, mounted by the same `side-panel/SidePanel.tsx` shell as `context-panel/`
│       ├── RecentFilesView.tsx   — Recent files list view
│       ├── RecentFilesView.css   — Recent files styles
│       ├── FavoritesView.tsx     — Bookmarks list view: renders all 4 bookmark types (file/heading/block/search) with type-appropriate icon and click resolution; HTML5 drag-and-drop reorder; right-click/Shift+F10 context menu (remove, reveal in explorer via the shared `slatebase:reveal-file` window event, rename via InlineInput) — reuses the generic `ContextMenu.tsx` rather than a dedicated component
│       ├── FavoritesView.test.tsx
│       └── FavoritesView.css     — Bookmarks view styles (incl. drag-over/dragging state)
├── assets/               — Static images
├── types/
│   └── nspell.d.ts       — Hand-written module declaration for `nspell`, which ships as untyped CommonJS with no `@types` package. Only the surface actually called is declared
└── test-setup.ts         — Vitest/Testing Library setup
```

## Architectural Patterns

- **Layered backend**: Config → Logger → Vault (data access) → Business → API (controller)
- **Composition root**: All dependencies wired in `backend/src/index.ts` (manual DI, no container)
- **Interface-driven**: Each layer exposes an `I*` interface (IVaultReader, IVaultService, ILogger, etc.)
- **Custom error classes**: Domain errors (VaultNotFoundError, PathTraversalError, etc.) mapped to HTTP status codes in the controller layer
- **Routes → service → store**: Route modules do auth checks + HTTP status mapping only; a service owns business logic; a store owns persistence (e.g. `pluginRoutes.ts` → `PluginService` → `InstalledPluginStore`/`PluginInstaller`). Some smaller modules collapse service+store into one class that implements the service interface directly (`PreferencesStore implements IPreferencesService`, `VaultConfigStore implements IVaultConfigService`) — acceptable when there's no business logic beyond persistence, but don't reach from a route straight into a store when there is.
- **New per-file/per-key JSON persistence → `shared/json-file-store.ts`**: Use `JsonFileStore<T>` for a single fixed file, `KeyedJsonFileStore<T>` for one file per key (userId/vaultId/tokenId/...). Both wrap the atomic temp→rename write and serialize read-modify-write via `AsyncMutex`/`KeyedMutex` — don't hand-roll another copy of this pattern. If a critical section spans more than one file's read-modify-write (e.g. a filesystem move plus an index update, as in `TrashService`), wrap the whole operation in `shared/async-mutex.ts`'s `KeyedMutex` directly instead.
- **Frontend state**: Single reducer with discriminated union actions, async action creators that call ApiClient then dispatch. Multi-vault trees cached in `vaultTrees: Record<string, DirectoryTree | null>` with lazy-loading on vault expand.
- **Co-located tests**: Test files sit next to their source files (`*.test.ts` / `*.test.tsx`)
- **AppContent decomposition**: Non-rendering effect groups (global keyboard shortcuts, workspace-restore lifecycle) live in dedicated `hooks/use*.ts` files rather than growing inline in `App.tsx` — see `useGlobalShortcuts.ts`, `useWorkspaceRestore.ts`. Prefer this over adding another `useEffect` block directly to `AppContent`.

## API Routes

All routes are prefixed with `/api/v1`. Every route module lives in `src/api/` and is listed
with its responsibility in the backend tree above; the public reference is in README.md.

Conventions that hold across all of them:

- Route modules do auth checks + HTTP status mapping only — business logic belongs in a service.
- Every module validates its input with Zod before calling into business logic.
- Error responses are uniformly `{ code, message, timestamp }`.
- `/events` (SSE) and `/mcp` are intercepted in `createHttpServer` before Hono sees them —
  `@hono/node-server` finalizes the response after the handler returns and would break the stream.
- Optional `linkIndexHook` on the routes that mutate files (vault, trash, MCP tools) keeps the
  link index in sync, so Graph/Tags never show entries for files that changed behind their back.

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
└── tokens/
    ├── <tokenId>.json        — Individual API token records (hash, userId, name, expiry, status)
    └── _by-user/
        └── <userId>.json     — Per-user token ID index (fast listing)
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

### Vault Internal Data (per vault directory)

```
data/vaults/<vaultId>/
├── .slatebase/
│   ├── config.json           — Per-vault configuration (templatesDirectory, dailyNotesDirectory, dailyNoteTemplateName, attachmentsDirectory)
│   ├── property-types.json   — Per-vault property type registry (PropertyTypeEntry[], max 200 — declared types for frontmatter keys)
│   ├── link-index.json       — Persistent link index (v2: forwardLinks, tags, properties)
│   ├── trash/
│   │   ├── _index.json       — Trash index (entries with id, originalPath, deletedAt, isDirectory)
│   │   └── <entryId>/        — Moved file/folder per trash entry
│   │       └── <originalName> — The actual file/folder content
│   └── versions/
│       └── <relativePath>/   — Version directory per file (mirrors file path structure)
│           ├── 20240120T143000123.md  — Version snapshot (YYYYMMDDTHHmmssSSS UTC timestamp)
│           └── ...
└── Templates/                — Template directory (configurable, default: "Templates")
    ├── daily.md              — Daily note template (optional)
    └── meeting.md            — Other templates (any .md file)
```

- **`.slatebase/` directory**: All Slatebase-internal data lives here (analogous to `.obsidian/` for Obsidian). Hidden from user tree (dot-prefix rule).
- **Trash**: Soft-deleted files moved to `.slatebase/trash/<id>/`. Atomic index updates (temp → rename). Configurable retention (0–365 days, default 30).
- **Versions**: Previous file content saved before each write. Configurable max per file (0–100, default 20). Timestamp format: `YYYYMMDDTHHmmssSSS` (UTC).
- **Link-Index**: Derived index rebuilt from vault content.
- **Config**: Vault configuration (templates dir, daily notes dir, daily note template name, attachments dir).
- **Templates**: Regular vault directory (visible). `.md` files used for "New from template" feature. Placeholder replacement: `{{date}}`, `{{time}}`, `{{title}}` plus Moment formats `{{date:FORMAT}}`/`{{time:FORMAT}}` (e.g. `{{date:dddd, D. MMMM YYYY}}`; bracket literals `[...]` may contain braces; month/day names English on the server, UI language for "Insert template").
- **Cleanup Job**: Periodic (default 24h interval). Purges expired trash + prunes excess versions. Per-file error isolation.

### File Visibility Rules (like Obsidian)

- **Dot-prefixed** files and directories (`.obsidian/`, `.slatebase/`, `.hidden-file`) are hidden from the user-visible tree, search, statistics, and link-index. They exist on disk and may be synced.
- **Underscore-prefixed** files and directories (`_drafts/`, `_archive.md`) are treated as normal user content — visible, searchable, indexed, synced (except at vault root due to CouchDB limitation).
