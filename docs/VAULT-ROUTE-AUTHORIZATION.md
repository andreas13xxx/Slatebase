# Vault Route Authorization Inventory

Inventory of every vault-scoped HTTP route (`/api/v1/vaults/:vaultId/*`), the access level
the default-deny middleware enforces for it, and the routes that are deliberately outside
that middleware. This is the reference for **where** authorization happens and **why** a
route has a level other than its HTTP-method default.

- The enforcement lives in `backend/src/api/vault-authorization-middleware.ts`. The levels
  that differ from the method default are listed in `VAULT_ROUTE_LEVEL_EXCEPTIONS` there;
  everything else follows the default. Every row below marked **Exception** must have a
  matching entry in that table.
- `backend/src/api/vault-authorization-middleware.test.ts` pulls its route list from the
  live `app.routes` of the wired app (not from this document) and resolves levels with the
  same `resolveRequiredLevel` export the middleware uses. It does **not** parse this
  document, so the document cannot be checked against the code mechanically — keep it
  current by hand when a route or its level changes.

Verified against `origin/master` @ `4c7b69f7` (2026-12-09, after v0.104.0). The route
inventory was derived from a scripted AST scan of every route registration in
`backend/src/api/*Routes.ts`, the mounts and feature guards in `backend/src/index.ts` and
the exception table; the vault-scoped part was cross-checked against the live `app.routes`
of the test harness (see "Counts"). This document deliberately gives **no line
numbers**: look a route up by file and function name (`rg "'/vaults/:vaultId/…'"`), line
numbers go stale with every edit.

**Default rule:** `GET`/`HEAD` → `read`. `POST`/`PUT`/`DELETE`/`PATCH` → `write`. A route
not listed in the exception table gets this default, so a newly added vault route is never
open. Levels are `read` (owner or any share), `write` (owner or a write share) and
`owner`.

## Where the check happens

Exactly one place checks vault access for REST: the middleware
(`createVaultAuthorizationMiddleware`, mounted in `index.ts` on
`/api/v1/vaults/:vaultId/*` **before** every route mount and feature guard). It delegates to
`checkVaultAccess()` in `backend/src/api/access-check.ts`:

- no session → **401**, unknown vault → **404**, known vault without the required level
  → **403** (`FORBIDDEN`).
- Handlers do not call `accessControl.check*` any more. Searching `backend/src/api` for
  `checkReadAccess`/`checkWriteAccess`/`checkOwnerAccess` finds only `access-check.ts` (the
  middleware goes through its `checkVaultAccess()`). The remaining callers are outside Hono:
  the MCP transport (`mcp/tool-handlers.ts`, `mcp/handlers.ts`, `mcp/query-base-tool.ts`),
  the per-vault filtering inside `search/search-service.ts` and the public-share service
  (`public-share/public-share-service.ts`, wired in `index.ts`), which re-checks the link
  creator's write access.
- Some handlers keep a session/vault-existence helper (`requireSession` in
  `vaultShareRoutes.ts`, `calendarRoutes.ts` and `mailOAuthRoutes.ts`, `requireVaultContext`
  in `gitSyncRoutes.ts` and `mailImportRoutes.ts`). They extract the session or the vault entry, not an access level.
- The config route factories (`createObsidianConfigRoutes()` and everything built on it, see
  below) take an `accessControl` dependency, but only to compute the recipients of the
  `vault:change` event (`publishVaultChange`). They perform **no** access check of their own;
  the level comes only from the middleware.
- Ownership is additionally enforced inside the services for vault deletion and rename
  (`deleteVaultWithChecks()` and `renameVault()` in `business/index.ts`). Because the
  middleware requires `owner` first, a non-owner now gets **403** from the middleware; the
  service-level 404 for "unknown vault or not the owner" is only a second line of defense
  (see F3).

## Exception table (`VAULT_ROUTE_LEVEL_EXCEPTIONS`)

15 entries: 4× `read` instead of `write`, 3× `write` instead of `read`, 8× `owner`.

| Level | Method + path (relative to `/vaults/:vaultId`) | Why |
|---|---|---|
| read (instead of write) | `POST /properties/query` | Read-only filter, POST only for the body. Read-share users need it. |
| read | `POST /bases/query` | Read-only query against the in-memory link index, POST only for the body. Read-only collaborators need it to open a `.base` view. |
| read | `PUT /plugins/:pluginId/settings` | A plugin's own settings (`data.json`) are written by plugins while they run; a read-only collaborator's plugin would otherwise fail on every save. |
| read | `POST /plugins/check-updates` | Update check, changes nothing. |
| write (instead of read) | `GET /public-shares`, `GET /public-shares/preview` | A public link publishes note content outside the server; even listing and previewing is for writers. |
| write | `GET /keychain/:secretId` | The keychain is shared by all plugins of the vault; reading a value is for writers (listing IDs stays `read`). |
| owner | `GET /shares`, `POST /shares`, `PUT /shares/:userId`, `DELETE /shares/:userId`, `POST /transfer` | Share management and ownership transfer, including the GET listing. |
| owner | `PUT /config` | Only the owner may change vault configuration. |
| owner | `DELETE ''` (vault itself) | `deleteVaultWithChecks()` requires ownership. |
| owner | `PATCH ''` (rename vault) | `renameVault()` requires ownership. Empty pattern = the bare vault path. |

Count check: read 4 + write 3 + owner 8 = 15.

The `write` and `owner` exceptions **tighten** access relative to the method default
(secrets, mailbox, calendar, third-party calls, share and config management). The `read`
exceptions relax the method default on purpose, because the operation is read-only (query,
update check) or because plugins write their own settings at run time.

## Feature guards

Feature toggles are a second gate, mounted in `index.ts` after the vault middleware: a
request first has to pass the session and the vault level, then the feature guard
(`createFeatureGuard`, answers **403** while the feature is off). The guards below were read
from `index.ts`; the defaults are the `defaultEnabled` values of `featureRegistry.register`
there.

| Feature (default) | Guarded routes |
|---|---|
| `obsidian-plugin-compat` (on) | `/vaults/:vaultId/plugins[/*]` (installed plugins and the vault store routes), `/plugin-store[/*]` |
| `obsidian-theme-store` (on) | `/theme-store[/*]`, `/vaults/:vaultId/theme-store[/*]` |
| `chat` (on) | `/chat/*` |
| `chat-video` (**off**) | `/chat/conversations/:conversationId/call/*` |
| `mcp` (on) | `/mcp/tokens[/*]` (the routes are registered only if `mcp` is on at start-up, it is a cold toggle) |
| `git-sync` (on) | `/vaults/:vaultId/git-sync[/*]` |
| `timeline` (on) | `/timeline[/*]` (user level, not vault-scoped) |
| `owntracks` (on) | `/owntracks[/*]` (user level, not vault-scoped) |
| `whatsapp` (**off**, cold) | `/whatsapp/*` (user level, not vault-scoped) |
| `mail-import` (on) | `/mail-import[/*]`, `/mail-oauth/*` (user level, not vault-scoped) |
| `calendar` (on) | `/calendar/*`, `/calendar-oauth/*` (user level, not vault-scoped) |
| `voice-transcription` (**off**) | `/vaults/:vaultId/transcribe` |
| `bases` (on) | `/vaults/:vaultId/bases/*` |
| `public-shares` (on) | `/vaults/:vaultId/public-shares[/*]`, `/public-shares[/*]`; the anonymous reader `/public/s/*` answers **404** instead of 403 |
| `activity-timeline` (on) | `/vaults/:vaultId/activity` |
| `error-reporting` (**off**) | `/error-reports` |
| `passkeys` (on) | `/auth/passkey/*`, `/users/me/passkeys/*`, `/admin/users/:userId/passkeys` |
| `mail-recovery` (on) | `/auth/password-reset/*`, `/auth/email/*`, `/users/me/email` |

No route guard exists for `mcp-oauth` (its endpoints are only registered when the OAuth
service exists and answer 404 while OAuth is unavailable, see `MCP.md`) or `companion` (no
backend routes). Routes that are not in this table (core vault routes, graph, properties,
search, snippets, themes, keychain, config files, auth, admin, preferences, welcome vault,
proxy, events, releases, features) are always available.

## Vault-scoped routes by module

Level column: the level the middleware enforces. "default" = follows the method default,
no exception. Route files are in `backend/src/api/`.

### Core vault CRUD — `index.ts` (`VaultRouteModule`)

Registered via `routeModules` → `createRouter()` → `app.route('/api/v1', router)`.

| Method | Path | Level |
|---|---|---|
| GET | `/vaults` | not vault-scoped — lists the caller's own vaults (`getVaultList(session.userId)`; admins may request all) |
| POST | `/vaults` | not vault-scoped — creates a vault owned by the caller |
| GET | `/vaults/:vaultId/tree`, `/files`, `/entries` | read (`/entries` stats/lists any path incl. dot-prefixed ones; `.git` and symlinks are never shown; `PUT /files` with `If-None-Match: *` is create-only and stays `write`) |
| PUT | `/vaults/:vaultId/files`, `/move`, `/rename` | write |
| POST | `/vaults/:vaultId/import/file`, `/import/folder` | write |
| DELETE | `/vaults/:vaultId/content` | write |
| PATCH | `/vaults/:vaultId` (rename vault) | **owner** — Exception |
| DELETE | `/vaults/:vaultId` | **owner** — Exception |

### `vaultShareRoutes.ts`

| Method | Path | Level |
|---|---|---|
| GET, POST | `/vaults/:vaultId/shares` | **owner** — Exception |
| PUT, DELETE | `/vaults/:vaultId/shares/:userId` | **owner** — Exception |
| POST | `/vaults/:vaultId/transfer` | **owner** — Exception |

### `vaultConfigRoutes.ts`

| Method | Path | Level |
|---|---|---|
| GET | `/vaults/:vaultId/config` | read |
| PUT | `/vaults/:vaultId/config` | **owner** — Exception |

### `markdownContentsRoutes.ts`

| Method | Path | Level |
|---|---|---|
| GET | `/vaults/:vaultId/markdown-contents` | read |

Text of every visible note in one response, for the plugin compat layer's `metadataCache`.
Returns only what `GET …/files` would return note by note (same service call per note), so
`read` is the right level.

### Graph, properties, search, upload, trash, versions, templates, statistics, transcription

All follow the method default; the only exception among them is `POST …/properties/query`.

| Module | Routes | Level |
|---|---|---|
| `graphRoutes.ts` | GET `/graph`, `/graph/meta`, `/backlinks`, `/tags`, `/aliases` | read |
| `propertyRoutes.ts` | GET `/properties`, `/properties/:key/values` | read |
| | POST `/properties/query` | **read** — Exception |
| `propertyTypeRoutes.ts` | GET `/property-types` | read |
| | PUT `/property-types`, `/property-types/:key` | write |
| `searchRoutes.ts` | GET `/vaults/:vaultId/search` | read |
| `tagRoutes.ts` | POST `/vaults/:vaultId/tags/rename` | write (rewrites notes) |
| | POST `/vaults/:vaultId/replace` | write |
| `uploadRoutes.ts` | POST `/upload` | write |
| `trashRoutes.ts` | GET `/trash` | read |
| | POST `/trash/:entryId/restore`, DELETE `/trash/:entryId` | write |
| `fileVersionRoutes.ts` | GET `/versions`, `/versions/content` | read |
| | POST `/versions/restore` | write |
| `templateRoutes.ts` | GET `/templates` | read |
| | POST `/templates/create` | write |
| `statisticsRoutes.ts` | GET `/statistics` | read |
| `transcriptionRoutes.ts` (feature `voice-transcription`) | POST `/transcribe` | write |
| `spellcheckDictionaryRoutes.ts` | GET `/spellcheck/words` | read |
| | POST `/spellcheck/words`, POST `/spellcheck/words/remove` | write (removal is a POST with the word in the body) |
| `activityRoutes.ts` (feature `activity-timeline`) | GET `/activity` | read |
| `basesRoutes.ts` (feature `bases`) | POST `/bases/query` | **read** — Exception |

`activityRoutes.ts` returns event types, file paths and acting users of the whole vault,
which every reader can see anyway in the tree and the file versions, so `read` is
intentional. The Bases handler only calls `ILinkIndex.queryForBase` on the index of the vault
in the URL (in-memory data plus `stat()` for file times); it writes nothing and reads no
other vault. The spellcheck words live in `<vault>/.slatebase/spellcheck-words.json`, are
shared by everyone who opens the vault and travel with Git Sync.

### Git Sync — `gitSyncRoutes.ts` (feature `git-sync`)

| Method | Path | Level |
|---|---|---|
| GET | `/git-sync`, `/git-sync/remotes/:remoteId/status` | read |
| PATCH | `/git-sync/branch`, `/git-sync/remotes/:remoteId` | write |
| POST | `/git-sync/generate-ssh-key`, `/git-sync/remotes`, `/git-sync/remotes/:remoteId/sync-now` | write |
| DELETE | `/git-sync/remotes/:remoteId` | write |

### Mail import — `mailImportRoutes.ts`, `mailOAuthRoutes.ts` (feature `mail-import`)

These routes are **not** under `/vaults/:vaultId`, so the vault authorization middleware does not
apply. Everything is scoped to the session user: accounts, sign-ins, import memory, status and the
OAuth apps belong to the user. An account names one **target vault** (`vaultId` in the body of
`POST /mail-import`, `PATCH /mail-import/:configId` and `POST /mail-oauth/start`); the route
answers `404 VAULT_NOT_FOUND` unless the user **owns** that vault (an unknown and a foreign vault
look the same). The import engine checks the ownership again on every run, so a transferred or
deleted vault stops the import (`MAIL_IMPORT_TARGET_VAULT_INVALID`, 409 for a click-import).

| Method | Path |
|---|---|
| GET, POST | `/mail-import` |
| PATCH, DELETE | `/mail-import/:configId` |
| POST | `/mail-import/:configId/import-now` |
| GET | `/mail-import/:configId/status`, `/mailbox-tree`, `/folders/messages`, `/folders/message`, `/folders/message/attachment` |
| POST | `/mail-import/:configId/import` |
| GET | `/mail-oauth/providers` |
| PUT | `/mail-oauth/providers/:provider` |
| POST | `/mail-oauth/start`, `/mail-oauth/complete` |

Deleting a vault switches off the accounts that target it; deleting a user removes all of the user's
mail data. Older installs are migrated at startup (`mail-import/migrate-to-owner.ts`).

### Calendar — `calendarRoutes.ts` (feature `calendar`)

User level, not vault-scoped: every route works on the caller's own data (the scope is the
session's user id), so there is no vault level and no exception.

| Method | Path |
|---|---|
| GET | `/calendar/accounts`, `/calendar/calendars`, `/calendar/events` |
| DELETE | `/calendar/accounts/:accountId` |
| GET | `/calendar-oauth/providers` |
| PUT | `/calendar-oauth/providers/:provider` |
| POST | `/calendar-oauth/start`, `/calendar-oauth/complete` |

`complete` is bound to the starting user by the single-use `state`. Deleting a user removes all
of the user's calendar data; older installs are migrated at startup (`calendar/migrate-to-owner.ts`). Tokens are never returned (account names only); events are limited
to a window of at most 400 days and at most 40 calendars (see the handler).

### Timeline — `timelineRoutes.ts` (feature `timeline`)

User level: 13 routes under `/timeline`, no `:vaultId`, so the vault middleware does not apply.
Settings, Google key and naming status belong to the signed-in user (`data/timeline/config/<userId>.json`,
key under scope id = user id). The day files go only into the user's own target vault
(`vaultId` in the settings): `TimelineService.target()` checks ownership on every call, a
foreign or deleted vault gives 404 `VAULT_NOT_FOUND`. Older installs are migrated at
startup (`timeline/migrate-to-owner.ts`).

| Method | Path |
|---|---|
| GET, PUT | `/timeline/config` |
| PUT, DELETE | `/timeline/google-key` |
| GET, POST | `/timeline/names` |
| POST | `/timeline/import` |
| GET | `/timeline/nearby`, `/timeline/days`, `/timeline/days/:date` |
| POST | `/timeline/days/:date/entries` |
| PATCH, DELETE | `/timeline/days/:date/entries/:key` |

### OwnTracks — `owntracksRoutes.ts` (feature `owntracks`, default on)

Own module, separate from Timeline. User level: 13 management routes under `/owntracks`, no `:vaultId`,
so the vault middleware does not apply. Settings, token and the target vault belong to the signed-in user
(`data/owntracks/config/<userId>.json`, token hash under scope id = user id). The places go only into
the user's own target vault: the settings name it, the service checks on every call that the user still
owns it (a given-away vault is never written to), and an unknown or foreign vault gives the same 404.
Raw points and known places stay in the target vault's `.slatebase/`. Older installs are migrated at
startup (`owntracks/migrate-to-owner.ts`); the old address `/owntracks/<vaultId>` keeps working and
checks the token of the vault's owner. Deleting a user removes settings and token; deleting a vault
takes it away as target.

| Method | Path | Level |
|---|---|---|
| GET, PUT | `/owntracks/config` | session, own settings (PUT with `vaultId`: own vault only, else 404) |
| POST, DELETE | `/owntracks/token` | session, own token (shown once) |
| GET | `/owntracks/status`, `/owntracks/recent` | session; need a target vault (last 50 requests with raw body and result, memory only) |
| GET, POST, PUT, DELETE | `/owntracks/places[/:id]`, `/owntracks/spots` | session; need a target vault |
| POST | `/owntracks/lookup`, `/owntracks/rewrite` | session; need a target vault; extra rate limits |
| POST | `/api/v1/owntracks/:id` | **public** — no session, no CSRF (`isPublicOwnTracksPath`); `:id` is the user id (or an old vault id); the user's token (Basic or Bearer) is the credential. Wrong tokens lock the IP out (20 per 10 min), 120 requests per user and minute, body max 64 KB. 409 when no target vault is chosen. |

### WhatsApp — `whatsappRoutes.ts` (feature `whatsapp`, default **off**, cold)

User level: 14 routes under `/whatsapp`, no `:vaultId`, so the vault middleware does not apply. The link,
the chats and the settings belong to the signed-in user. The notes go only into the user's own target
vault: the service checks on every import that the user still owns it, and an unknown or foreign vault
gives the same 404. The login keys sit encrypted under `data/whatsapp/auth/<userId>/` (AES-256-GCM, module
secret key), the stored chats under `data/whatsapp/chats/<userId>/`. The module only reads: it sends nothing.

| Method | Path | Level |
|---|---|---|
| GET, PUT | `/whatsapp/config` | session, own settings (PUT with `vaultId`: own vault only, else 404) |
| GET | `/whatsapp/status` | session; carries the pairing code while linking (`no-store`) |
| POST | `/whatsapp/connect`, `/whatsapp/disconnect`, `/whatsapp/logout` | session; extra rate limit (10 per 10 min) |
| GET | `/whatsapp/chats`, `/whatsapp/chats/:chatId/messages` | session, own chats only |
| GET | `/whatsapp/chats/:chatId/messages/:messageId/media` | session, own media only; served with an allowlisted type, `nosniff`, a `default-src 'none'; sandbox` policy; non-inline types as download |
| POST | `/whatsapp/chats/:chatId/read` | session, own chats only; marks read in Slatebase, WhatsApp is not told |
| POST | `/whatsapp/chats/:chatId/send` | session; text (optionally as an answer), into a stored chat, needs an open connection (409 otherwise); 20 per minute |
| POST | `/whatsapp/chats/:chatId/send-file` | session; multipart (file up to 25 MB, caption, replyTo), same limits and bucket as `send`; 413 over the size |
| POST | `/whatsapp/chats/:chatId/messages/:messageId/media` | session, own chats only; fetches an older medium (needs an open connection; 502 when WhatsApp cannot deliver it); 30 per minute |
| POST | `/whatsapp/import` | session; needs a target vault; extra rate limit |

### Public shares — `publicShareRoutes.ts` (feature `public-shares`, default on)

| Method | Path | Level |
|---|---|---|
| POST | `/vaults/:vaultId/public-shares` | write |
| GET | `/vaults/:vaultId/public-shares`, `/public-shares/preview` | **write** — Exception |
| PUT, DELETE | `/vaults/:vaultId/public-shares/:id` | write |
| POST | `/vaults/:vaultId/public-shares/:id/regenerate` | write |

The handlers additionally check that a link ID belongs to the vault in the URL, so write
access to one vault never reaches another vault's links. The non-vault routes (`GET
/api/v1/public-shares`, `DELETE /api/v1/public-shares/:id`: session, own links only) and the
anonymous reader routes are in "Routes outside the vault middleware".

### Keychain — `keychainRoutes.ts`

| Method | Path | Level |
|---|---|---|
| GET | `/keychain` | read (IDs only, no values) |
| GET | `/keychain/:secretId` | **write** — Exception |
| PUT, DELETE | `/keychain/:secretId` | write |

### Plugins — `pluginRoutes.ts`, `pluginStoreRoutes.ts` (feature `obsidian-plugin-compat`)

Plugin code and activation live in the vault (`.obsidian/plugins/`,
`community-plugins.json`) and run in every user's browser, so installing, uninstalling,
updating and activating need **write**. Mounted at `/api/v1/vaults/:vaultId/plugins`
(`pluginRoutes`, and `createVaultPluginStoreRoutes` at the same prefix with non-overlapping
paths).

| Method | Path | Level |
|---|---|---|
| GET | `/registry`, `/`, `/:pluginId`, `/:pluginId/bundle`, `/:pluginId/styles`, `/:pluginId/settings` | read |
| PUT | `/registry` | write |
| POST | `/` (ZIP install) | write |
| DELETE | `/:pluginId` | write |
| PUT | `/:pluginId/settings` | **read** — Exception |
| POST | `/store-install`, `/update-all`, `/:pluginId/update` | write |
| POST | `/check-updates` | **read** — Exception |

### Snippets — `snippetRoutes.ts`

Mounted at `/vaults/:vaultId/snippets`. Snippets are vault content (`.obsidian/snippets/`)
that applies to every user, so reads need `read` and every mutation needs `write`. No
exception.

| Method | Path | Level |
|---|---|---|
| GET | `/registry`, `/`, `/:snippetId` | read |
| PUT | `/registry`, `/:snippetId` | write |
| POST | `/` | write |
| DELETE | `/:snippetId` | write |

### Themes — `themeRoutes.ts`, `themeStoreRoutes.ts`

`themeRoutes` (mounted at `/vaults/:vaultId/themes`): GET `/`, `/active`, `/:themeId` → read;
PUT `/active`, `/:themeId` and DELETE `/:themeId` → write. A theme is a file in the vault
(`.obsidian/themes/`) and the selection (`.obsidian/appearance.json`) applies to every user.

`createVaultThemeStoreRoutes` (mounted at `/vaults/:vaultId/theme-store`, feature
`obsidian-theme-store`): GET `/updates` → read; POST `/install` → write (it writes theme
files). No exceptions. The catalog routes `GET /api/v1/theme-store/themes` and `/screenshot`
involve no vault (see below).

### Obsidian config files — `obsidianConfigRoutes.ts` (shared factory)

`createObsidianConfigRoutes()` builds a `GET /` + `PATCH /` pair. Each set is mounted at
`/api/v1/vaults/:vaultId/<name>`. All follow the method default (GET `read`, PATCH `write`)
and have **no** entry in the exception table. The files apply to every user of the vault.
Each PATCH publishes `vault:change` for the file. As described in "Where the check happens",
the factories hold an `accessControl` only for event recipients and do no access check.

| Mount | File | Level |
|---|---|---|
| `/app-config` | `.obsidian/app.json` | GET read, PATCH write |
| `/appearance-config` | `.obsidian/appearance.json` | GET read, PATCH write |
| `/graph-config` | `.obsidian/graph.json` | GET read, PATCH write |
| `/bookmarks-config` | `.obsidian/bookmarks.json` | GET read, PATCH write |
| `/hotkeys-config` | `.obsidian/hotkeys.json` | GET read, PATCH write |
| `/page-preview-config` | `.obsidian/page-preview.json` | GET read, PATCH write |
| `/command-palette-config` | `.obsidian/command-palette.json` (pinned commands) | GET read, PATCH write |
| `/explorer-sort-config` | `sortOrder` of the file-explorer leaf in `.obsidian/workspace.json` | GET read, PATCH write |
| `/workspaces-config` | `.obsidian/workspaces.json` (saved layouts) | GET read, PATCH write |

`explorer-sort-config` is the only route that touches `workspace.json` (the whole window
layout of one Obsidian window). Its service changes only that single field and leaves the
rest of the file alone; a file that is not a JSON object is never overwritten
(`obsidian-config/explorer-sort-config.ts`). Because it applies to everyone who opens the
vault, it is `write` like the other config files. The saved layouts in `workspaces.json` are
separate and served by `/workspaces-config`.

## Routes outside the vault middleware

Not under `/api/v1/vaults/:vaultId/*`, listed so the inventory is complete. They are guarded
by the session middleware (`/api/v1/*`) unless noted. None of them reads or writes vault
content, except where the table says how access is restricted.

| Method | Path | Source | Auth / why outside |
|---|---|---|---|
| GET | `/healthz`, `/readyz` | `healthRoutes.ts` | none (app root, liveness/readiness) |
| GET | `/api/v1/version` | `versionRoutes.ts` | none (explicitly skipped in `auth/middleware.ts`) |
| GET | `/.well-known/mcp.json` | `mcpWellKnownRoute.ts` | none (public discovery document) |
| GET | `/.well-known/oauth-protected-resource[…]`, `/.well-known/oauth-authorization-server` | `oauthMetadataRoutes.ts` | none (public OAuth metadata) |
| POST | `/api/v1/oauth/register`, `/oauth/token`, `/oauth/revoke` | `oauthRoutes.ts` | no session; called by the MCP client (listed in `PUBLIC_AUTH_POST_PATHS`), own rate limits; credentials are the PKCE code / refresh token |
| GET, POST, DELETE | `/api/v1/oauth/authorize/request`, `/oauth/authorize/decision`, `/oauth/grants`, `/oauth/grants/:grantId` | `oauthRoutes.ts` | session (own consent and grants) |
| ANY | `/api/v1/mcp` | `mcpRoutes.ts` | handled outside Hono by the `node:http` server in `index.ts` (exact match on `req.url === '/api/v1/mcp'`, only if the MCP handler exists; POST/GET/DELETE are served, `OPTIONS` is answered, anything else gets 405); own Bearer token (skipped in session auth and CSRF). Vault access is checked per tool, see "MCP tools" |
| GET, POST, DELETE | `/api/v1/mcp/tokens[/…]` | `mcpTokenRoutes.ts` | session, feature `mcp`, registered only if `mcp` is on at start-up (own tokens; creating one has its own limiter) |
| POST | `/api/v1/auth/login`, `/auth/logout`, `/auth/sse-ticket`; GET `/auth/session`, `/auth/sessions`; DELETE `/auth/sessions[/:sessionId]` | `authRoutes.ts` | login is public; the others need a session (own sessions) |
| POST | `/api/v1/auth/passkey/login/{options,verify}`, `/auth/passkey/register/{options,verify}`; PUT, DELETE `/users/me/passkeys/:id`; DELETE `/admin/users/:userId/passkeys` | `passkeyRoutes.ts` | login options/verify are public (Origin checked instead of CSRF); the rest need a session, the admin route an admin; feature `passkeys` |
| GET, POST | `/api/v1/auth/capabilities`, `/auth/password-reset/*`, `/auth/email/verify` | `accountRoutes.ts` | public (`isPublicAuthPath`); feature `mail-recovery` for the reset/verify routes |
| GET, PUT | `/api/v1/users/me/security`, `/users/me/email` | `accountRoutes.ts` | session (own account) |
| GET, PUT, DELETE | `/api/v1/users/me`, `/users/me/password`, `/users/search` | `userRoutes.ts` | session (own account; search by user) |
| GET, PUT, PATCH | `/api/v1/users/me/recent-files`, `/users/me/favorites`, `/users/me/ui-settings` | `preferencesRoutes.ts` | session (own preferences) |
| GET, PATCH | `/api/v1/users/me/vault-settings/:vaultId` | `preferencesRoutes.ts` | session only — see F4 |
| POST | `/api/v1/error-reports` | `errorReportRoutes.ts` | session + CSRF + feature `error-reporting`; 64 KB body limit, Zod, 30 batches/min/user (own limiter, exempt from the central write limit); answers 204 |
| POST | `/api/v1/welcome-vault` | `welcomeVaultRoutes.ts` | session + per-user rate limit; creates a brand-new vault for the caller |
| GET | `/api/v1/releases` | `releaseRoutes.ts` | session (GitHub release list, cached by `release-info/`) |
| GET | `/api/v1/features`; admin routes under `/api/v1/admin/features` | `featureRoutes.ts` | session; the admin routes need an admin (via the admin sub-app guard, see the admin row below) |
| various | `/api/v1/admin/users*`, `/admin/config`, `/admin/restart`, `/admin/audit`, `/admin/logs`, `/admin/account-settings*` | `adminRoutes.ts`, `accountSettingsRoutes.ts` | session + admin role; not vault-scoped. The admin role is enforced by the `app.use('*')` guard of the admin sub-app in `adminRoutes.ts` (`session.role !== 'admin'` → 403), which covers `/admin/users*`, `/admin/config`, `/admin/restart`, `/admin/audit` and `/admin/logs`; `accountSettingsRoutes.ts` additionally calls `requireAdmin` itself. `/admin/features*` has **no own check**: it is protected only because the router (with that guard) is mounted at `/api/v1` (`app.route('/api/v1', router)` in `index.ts`) before `adminFeatureApp` is mounted at `/api/v1/admin`) — reproduced with a small Hono test (403 without admin, 200 with); the protection depends on that mount order |
| POST | `/api/v1/proxy` | `proxyRoutes.ts` | session; CORS-free HTTP proxy for plugins; default-deny by `allowedOrigins`, SSRF protection, rate limit (see the module header) |
| GET | `/api/v1/events` | `sseRoutes.ts` | SSE ticket or session token. In production the request is answered by the `node:http` intercept in `index.ts` before Hono sees it (ticket, or Bearer/cookie session, parsed by hand); the Hono route with `ticketOrTokenMiddleware` is registered as well but is shadowed for `GET`. Event delivery targets are set by the publisher (`kind: 'users'` with the users that have access to the vault); delivery filtering inside `realtime/` was not re-verified here |
| GET | `/api/v1/search` | `searchRoutes.ts` | session; `vaultIds` come from the query, access is checked per vault inside `SearchService.searchMultiVault` |
| GET | `/api/v1/plugin-store/plugins`, `/plugins/stats`, `/plugins/:pluginId/manifest` | `pluginStoreRoutes.ts` | session, feature `obsidian-plugin-compat`; community catalog, no `:vaultId`. `accessControl`/`vaultRegistry` are on its dependency interface but unused |
| GET | `/api/v1/theme-store/themes`, `/theme-store/screenshot` | `themeStoreRoutes.ts` | session, feature `obsidian-theme-store`; no vault |
| POST | `/api/v1/mail-oauth/complete`, `/calendar-oauth/complete` | `mailOAuthRoutes.ts`, `calendarRoutes.ts` | session; bound to the starting user by the single-use `state` |
| GET, DELETE | `/api/v1/public-shares`, `/public-shares/:id` | `publicShareRoutes.ts` | session, own links only (creator only for DELETE) |
| GET, POST | `/api/v1/public/s/:token`, `…/unlock`, `…/asset` | `publicShareRoutes.ts` (reader) | anonymous; bypass session auth and CSRF via `isPublicSharePath` (strict token pattern, exactly those three method/path combinations) |
| GET, POST, DELETE | `/api/v1/chat/*` (7 routes) | `chatRoutes.ts` | session, feature `chat` (own conversations); call signalling additionally needs `chat-video` |

Conditional registration: `/api/v1/mcp/tokens*` (5 routes) only while the `mcp` feature is on at start-up and the token service exists; `/api/v1/oauth/*` (7 routes) and the `/.well-known/oauth-*` documents (3 routes) only if the OAuth service exists; `ANY /api/v1/mcp` only if the MCP handler exists. That is 16 of the 99 routes below.

The link token of the public share reader routes is the credential. The routes have their
own rate limits and answer 404 for unknown, expired and revoked links alike (and for
everything while the feature is off). They also answer 404 (`/unlock` included) when the
link's creator no longer exists or no longer has **write** access to the vault — that is
checked on every request, not only when the link is created. Threat model and cleanup:
`SECURITY-AUDIT.md`, A01, public share links.

## MCP tools

Not covered by the Hono middleware (own transport); each tool checks the vault itself with
the same levels as the REST method defaults (`mcp/tool-handlers.ts`,
`mcp/query-base-tool.ts`). No MCP tool needs **owner**. Details: `MCP.md`.

| Tool | Level | Check |
|------|-------|-------|
| `list_vaults` | — | `getVaultList(userId)` returns only the user's accessible vaults |
| `get_vault_structure`, `search_vault`, `read_file`, `query_base` | read | `checkReadAccess` |
| `write_file`, `create_directory`, `delete_file`, `move_file`, `rename_file` | write | OAuth scope `mcp:write` first (`writeScopeError`), then `checkWriteAccess` |
| Resource `resources/list` | — | `getVaultList(userId)`, user from the session context |
| Resource `resources/read` (`vault://…`) | read | `checkReadAccess` |

## Design decisions and findings

**F1 — `mailbox-tree` and the mail view spend a stored secret. Resolved.** The folder tree
route used to be a `read` route that decrypted the stored IMAP password (or now an OAuth
token) and opened an outbound connection, i.e. a read-level route spending a write-tier
credential. The mail view's routes (folder tree, message list, message, attachment,
click-import, adding an account by OAuth) are now owner-only (exception table).

**F2 — Plugin-store mutations were too weak. Resolved.** `store-install`, `update-all` and
`/:pluginId/update` write plugin code into the vault and now need `write`; only
`check-updates`, which changes nothing, stays at `read`.

**F3 — Vault deletion has a different 404-vs-403 pattern in the service.** The middleware
returns 404 for an unknown vault and 403 for a known vault without the required level, for
every route. Behind it, `deleteVaultWithChecks()` (and `renameVault()`) throw
`VaultNotFoundError` (404) for *both* an unknown vault and a vault owned by someone else, so
the service does not reveal that a vault exists. With `DELETE ''` and `PATCH ''` at `owner`,
a non-owner is stopped earlier by the middleware with 403. The service-level behavior
remains as defense in depth for callers that bypass the middleware; no cross-route
unification of 404/403 is attempted.

**F4 — `GET`/`PATCH /users/me/vault-settings/:vaultId` have a `:vaultId`-shaped parameter but no vault check.**
They read and write a per-user preferences record keyed by `session.userId` (and the
`vaultId` string), not vault content, and the preferences module has no `vaultRegistry` or
`accessControl` wired in. Deliberately out of scope for the vault middleware; a user can only
touch their own record. Open as a decision, not a gap in vault content protection.

**F5 — `VaultController` once treated `accessControl` as optional. Resolved.** Enforcement
is now structural: it happens in the middleware, not in each handler, and the handler-level
checks were removed. The controller's `accessControl` is a required dependency (it is still
used to compute event recipients), and the test file for handler-level 403s was reduced to
the success and `VaultNotFoundError` mapping tests; the 403 coverage lives in
`vault-authorization-middleware.test.ts`/`integration.test.ts`.

**F6 — `POST …/bases/query` needed `read`. Resolved.** Without an exception it defaulted to
`write` and read-only collaborators got 403 on every Bases view. One exception row
(`POST /bases/query` → `read`), same as `/properties/query`; test in
`vault-authorization-middleware.test.ts` (reader 200, non-member 403).

**F8 — The table-driven test does not cover every vault route (open).** The sweep wires
`app` by hand in `vault-authorization-middleware.test.ts`; it mounts the core vault routes
and most feature modules but **not** themes (6 routes), theme-store vault routes (2),
hotkeys-config, page-preview-config, command-palette-config, explorer-sort-config and workspaces-config (2 each),
activity (1), spellcheck (3), 22 routes in all (mail, calendar and timeline are user level and no longer part of it). Bases (the 23rd route) is
covered by a separate small harness in the same file. For the unmounted modules only
`resolveRequiredLevel` assertions exist (for example the rename cases), so
the 403 sweep cannot detect a missing guard on those routes. The middleware itself is
mounted in `index.ts` for all of them, so this is a test-coverage gap, not an access gap.

(F7 was obsolete and has been removed; F-numbers are kept stable.)

## Counts

Full inventory (scripted AST scan of every `get/post/put/patch/delete` registration in
`backend/src/api/*Routes.ts` plus the `index.ts` mounts): **257** routes — **131** under
`/api/v1/vaults/:vaultId/*` (54 read, 64 write, 13 owner; 21 of them are exception rows) and
**126** outside that pattern (125 Hono routes plus the `node:http`-handled `ANY /api/v1/mcp`).
Of the 131, **31** are in modules the test sweep does not mount (see F8), so the sweep
itself sees exactly **100**: dumped from `app.routes` of the test harness at this commit,
method, path and level of all 100 are identical to the scan, and the 175 tests in
`vault-authorization-middleware.test.ts` pass. The sweep itself only asserts that it found
more than 50.

| Item | Count |
|---|---|
| `VAULT_ROUTE_LEVEL_EXCEPTIONS` entries | 21 (4 read, 4 write, 13 owner) |
| All route registrations | 257 |
| Vault-scoped routes by module | 131 (54 read, 64 write, 13 owner) |
| Vault routes not covered by the test sweep | 31 (30 unmounted, plus Bases with its own harness) |
| Routes outside the middleware pattern | 126, see "Routes outside the vault middleware" (16 registered conditionally) |
| Open findings | F4, F8 (F1, F2, F5, F6 resolved; F3 is a note on the service layer; F7 removed) |
