// Vault authorization middleware — default-deny access control for vault-scoped routes.
//
// Mounted once on `/api/v1/vaults/:vaultId/*` in the composition root, ahead of every
// vault-related route registration. The required access level is derived from the HTTP
// method (GET/HEAD -> read, everything else -> write) unless the route's sub-path matches
// an entry in VAULT_ROUTE_LEVEL_EXCEPTIONS, in which case that entry wins. A newly added
// route that isn't listed here defaults to `write` — never open — which is the point: this
// file is the one place a route's required level can be looked up, and both the middleware
// and the table-driven test (vault-authorization-middleware.test.ts) resolve levels through
// the same `resolveRequiredLevel` export, so they cannot drift apart.
//
// See docs/VAULT-ROUTE-AUTHORIZATION.md for the full route inventory and the reason for each
// exception. Exceptions go both ways: some relax the method default because the operation is
// read-only or must work for read-only collaborators (queries, update check, plugin settings);
// others tighten it (public shares, keychain, private data such as mail, calendar and timeline,
// and share/config/vault management).

import type { MiddlewareHandler } from 'hono'
import type { IVaultAccessControl } from '../business/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { checkVaultAccess, type VaultAccessLevel } from './access-check.js'

export interface VaultRouteLevelException {
  /** HTTP method, upper-case (e.g. 'POST'). */
  method: string
  /** Path pattern relative to `/vaults/:vaultId`, e.g. '/shares/:userId'. Empty string matches the bare vault path. */
  pathPattern: string
  level: VaultAccessLevel
}

/**
 * Routes whose enforced level differs from the HTTP-method default.
 * An entry either relaxes the default (read-only operation behind a POST, or something
 * read-only collaborators must be able to do) or tightens it (content that leaves the server,
 * stored credentials, private data, vault management). Each one is justified in
 * docs/VAULT-ROUTE-AUTHORIZATION.md; add the matching row there when you add or change an entry,
 * and make it a deliberate decision, since a wrong level changes who may call the route.
 */
export const VAULT_ROUTE_LEVEL_EXCEPTIONS: VaultRouteLevelException[] = [
  // --- read instead of the write/patch/delete default ---
  // propertyRoutes.ts — read-only filter, POST verb used for the query body only.
  { method: 'POST', pathPattern: '/properties/query', level: 'read' },
  // basesRoutes.ts — resolves a .base query against the vault's in-memory link index; reads only,
  // POST verb used for the query body only. Read-only collaborators need it to open a .base view.
  { method: 'POST', pathPattern: '/bases/query', level: 'read' },
  // pluginRoutes.ts — plugin code and activation live in the vault (.obsidian/plugins/,
  // community-plugins.json) and run in every user's browser, so installing, deleting and
  // activating need write access (they fall through to the write default). What stays at read:
  // a plugin's own settings (data.json), which plugins write while they run — a read-only
  // collaborator's plugin would otherwise fail on every save. (Secrets are no longer per plugin:
  // see the keychain exception below.)
  { method: 'PUT', pathPattern: '/plugins/:pluginId/settings', level: 'read' },
  // pluginStoreRoutes.ts (vault-scoped) — installing and updating write plugin code into the
  // vault, so store-install, update-all and update need write access (default). Only the update
  // check, which changes nothing, stays at read.
  { method: 'POST', pathPattern: '/plugins/check-updates', level: 'read' },

  // --- write instead of the read default ---
  // publicShareRoutes.ts — a public link exposes note content outside the server, so even listing
  // the links of a vault and previewing what one would include is reserved for writers.
  { method: 'GET', pathPattern: '/public-shares', level: 'write' },
  { method: 'GET', pathPattern: '/public-shares/preview', level: 'write' },
  // keychainRoutes.ts — the keychain is shared by every plugin of the vault, so reading a value
  // is reserved for writers; listing the entry IDs (default read) reveals no values.
  { method: 'GET', pathPattern: '/keychain/:secretId', level: 'write' },

  // --- owner instead of the read/write default ---
  // vaultShareRoutes.ts — share management is owner-only, including the GET listing.
  { method: 'GET', pathPattern: '/shares', level: 'owner' },
  { method: 'POST', pathPattern: '/shares', level: 'owner' },
  { method: 'PUT', pathPattern: '/shares/:userId', level: 'owner' },
  { method: 'DELETE', pathPattern: '/shares/:userId', level: 'owner' },
  { method: 'POST', pathPattern: '/transfer', level: 'owner' },
  // mailImportRoutes.ts / mailOAuthRoutes.ts — the mail view reads the owner's real mailbox through a
  // stored credential and writes what it finds into the vault. Collaborators, even with write access,
  // must not browse that mailbox, so listing, reading, attachments, click-import and adding an
  // account by OAuth are owner-only, and so is the folder tree, which now also connects with an OAuth
  // token. (The remaining config routes keep their method defaults.)
  { method: 'GET', pathPattern: '/mail-import/:configId/mailbox-tree', level: 'owner' },
  { method: 'GET', pathPattern: '/mail-import/:configId/folders/messages', level: 'owner' },
  { method: 'GET', pathPattern: '/mail-import/:configId/folders/message', level: 'owner' },
  { method: 'GET', pathPattern: '/mail-import/:configId/folders/message/attachment', level: 'owner' },
  { method: 'POST', pathPattern: '/mail-import/:configId/import', level: 'owner' },
  { method: 'POST', pathPattern: '/mail-oauth/start', level: 'owner' },
  // The vault's own OAuth app (client id, secret set?) and its change: the owner registers the app, nobody else sees or edits it.
  { method: 'GET', pathPattern: '/mail-oauth/providers', level: 'owner' },
  { method: 'PUT', pathPattern: '/mail-oauth/providers/:provider', level: 'owner' },
  // calendarRoutes.ts — a calendar is the owner's private data, read through a stored sign-in. Accounts,
  // calendars, events and adding an account are owner-only, collaborators see nothing of it.
  { method: 'GET', pathPattern: '/calendar/accounts', level: 'owner' },
  { method: 'DELETE', pathPattern: '/calendar/accounts/:accountId', level: 'owner' },
  { method: 'GET', pathPattern: '/calendar/calendars', level: 'owner' },
  { method: 'GET', pathPattern: '/calendar/events', level: 'owner' },
  { method: 'POST', pathPattern: '/calendar-oauth/start', level: 'owner' },
  { method: 'GET', pathPattern: '/calendar-oauth/providers', level: 'owner' },
  { method: 'PUT', pathPattern: '/calendar-oauth/providers/:provider', level: 'owner' },
  // timelineRoutes.ts — the target folder and the place-name service decide where files go and what leaves the server.
  { method: 'PUT', pathPattern: '/timeline/config', level: 'owner' },
  { method: 'PUT', pathPattern: '/timeline/google-key', level: 'owner' },
  { method: 'DELETE', pathPattern: '/timeline/google-key', level: 'owner' },
  // owntracksRoutes.ts — the settings, the token and the status of the location feed are the owner's alone.
  { method: 'GET', pathPattern: '/owntracks/config', level: 'owner' },
  { method: 'PUT', pathPattern: '/owntracks/config', level: 'owner' },
  { method: 'POST', pathPattern: '/owntracks/token', level: 'owner' },
  { method: 'DELETE', pathPattern: '/owntracks/token', level: 'owner' },
  { method: 'GET', pathPattern: '/owntracks/status', level: 'owner' },
  { method: 'GET', pathPattern: '/owntracks/recent', level: 'owner' },
  { method: 'GET', pathPattern: '/owntracks/places', level: 'owner' },
  { method: 'POST', pathPattern: '/owntracks/places', level: 'owner' },
  { method: 'PUT', pathPattern: '/owntracks/places/:id', level: 'owner' },
  { method: 'DELETE', pathPattern: '/owntracks/places/:id', level: 'owner' },
  { method: 'GET', pathPattern: '/owntracks/spots', level: 'owner' },
  { method: 'POST', pathPattern: '/owntracks/lookup', level: 'owner' },
  { method: 'POST', pathPattern: '/owntracks/rewrite', level: 'owner' },
  // The search near a point sends coordinates to a third party; reading rights are not enough for that.
  { method: 'GET', pathPattern: '/timeline/nearby', level: 'write' },
  // vaultConfigRoutes.ts — only the owner may change vault configuration.
  { method: 'PUT', pathPattern: '/config', level: 'owner' },
  // DELETE /vaults/:vaultId — deleteVaultWithChecks() requires ownership (business/index.ts).
  { method: 'DELETE', pathPattern: '', level: 'owner' },
  // PATCH /vaults/:vaultId renames the vault — renameVault() requires ownership.
  { method: 'PATCH', pathPattern: '', level: 'owner' },
]

interface CompiledException {
  method: string
  regex: RegExp
  level: VaultAccessLevel
}

function compilePattern(pathPattern: string): RegExp {
  const escaped = pathPattern
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/')
  return new RegExp(`^${escaped}$`)
}

const COMPILED_EXCEPTIONS: CompiledException[] = VAULT_ROUTE_LEVEL_EXCEPTIONS.map((exception) => ({
  method: exception.method,
  regex: compilePattern(exception.pathPattern),
  level: exception.level,
}))

/**
 * Resolves the access level required for a vault-scoped route.
 * `subPath` is the request path relative to `/vaults/:vaultId` (e.g. '/shares/user-1', or
 * '' for the bare vault path). Checks VAULT_ROUTE_LEVEL_EXCEPTIONS first; falls back to the
 * HTTP-method default (GET/HEAD -> read, everything else -> write) for anything not listed —
 * a newly added route is never open by default.
 */
export function resolveRequiredLevel(method: string, subPath: string): VaultAccessLevel {
  const upperMethod = method.toUpperCase()
  for (const exception of COMPILED_EXCEPTIONS) {
    if (exception.method === upperMethod && exception.regex.test(subPath)) {
      return exception.level
    }
  }
  return upperMethod === 'GET' || upperMethod === 'HEAD' ? 'read' : 'write'
}

/**
 * Computes the request path relative to `/vaults/:vaultId`, regardless of what the app is
 * mounted under (`/api/v1/vaults/:vaultId/...` in production, potentially a bare
 * `/vaults/:vaultId/...` in tests). Returns '' for the bare vault path.
 */
function subPathAfterVaultId(fullPath: string, vaultId: string): string {
  const marker = `/vaults/${vaultId}`
  const idx = fullPath.indexOf(marker)
  if (idx === -1) {
    return fullPath
  }
  return fullPath.slice(idx + marker.length)
}

export interface VaultAuthorizationMiddlewareDeps {
  vaultRegistry: IVaultRegistry
  accessControl: IVaultAccessControl
}

/**
 * Creates the default-deny authorization middleware for `/api/v1/vaults/:vaultId/*`.
 * Must be registered before every vault-related route mount (app.route/app.use only guard
 * requests registered after them in Hono) — see index.ts wiring next to the feature guards.
 */
export function createVaultAuthorizationMiddleware(deps: VaultAuthorizationMiddlewareDeps): MiddlewareHandler {
  const { vaultRegistry, accessControl } = deps
  return async (c, next) => {
    const vaultId = c.req.param('vaultId')
    if (vaultId === undefined) {
      await next()
      return
    }

    const subPath = subPathAfterVaultId(c.req.path, vaultId)
    const level = resolveRequiredLevel(c.req.method, subPath)

    const result = await checkVaultAccess(c, vaultId, level, vaultRegistry, accessControl)
    if (!result.authorized) {
      return result.response
    }

    await next()
    return
  }
}
