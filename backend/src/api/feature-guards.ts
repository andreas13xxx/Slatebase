// Which route prefixes belong to which feature toggle. Kept as one table (not a run of app.use calls
// in index.ts) so a test can check it against the real route paths: a path missing here is served
// while its feature is switched off.

import type { Hono } from 'hono'
import { createFeatureGuard } from '../feature-toggle/index.js'
import type { IFeatureToggleService } from '../feature-toggle/index.js'

/** `[feature, path patterns]`. A `/*` pattern also matches the bare prefix in Hono. */
export const FEATURE_GUARDS: ReadonlyArray<readonly [feature: string, patterns: readonly string[]]> = [
  ['chat', ['/api/v1/chat/*']],
  ['chat-video', ['/api/v1/chat/conversations/:conversationId/call/*']],
  ['obsidian-theme-store', ['/api/v1/theme-store/*', '/api/v1/theme-store', '/api/v1/vaults/:vaultId/theme-store/*', '/api/v1/vaults/:vaultId/theme-store']],
  ['obsidian-plugin-compat', ['/api/v1/vaults/:vaultId/plugins/*', '/api/v1/vaults/:vaultId/plugins', '/api/v1/plugin-store/*', '/api/v1/plugin-store']],
  ['mcp', ['/api/v1/mcp/tokens', '/api/v1/mcp/tokens/*']],
  ['git-sync', ['/api/v1/vaults/:vaultId/git-sync', '/api/v1/vaults/:vaultId/git-sync/*']],
  ['timeline', ['/api/v1/timeline/*', '/api/v1/timeline']],
  ['owntracks', ['/api/v1/owntracks/*']],
  ['whatsapp', ['/api/v1/whatsapp/*']],
  ['mail-import', ['/api/v1/mail-import', '/api/v1/mail-import/*', '/api/v1/mail-oauth/*']],
  ['calendar', ['/api/v1/calendar/*', '/api/v1/calendar-oauth/*']],
  ['voice-transcription', ['/api/v1/vaults/:vaultId/transcribe']],
  ['bases', ['/api/v1/vaults/:vaultId/bases/*']],
  ['public-shares', ['/api/v1/vaults/:vaultId/public-shares', '/api/v1/vaults/:vaultId/public-shares/*', '/api/v1/public-shares', '/api/v1/public-shares/*']],
  // `/activity/daily` is a second route under the same prefix; the bare pattern alone let it through.
  ['activity-timeline', ['/api/v1/vaults/:vaultId/activity', '/api/v1/vaults/:vaultId/activity/*']],
  ['passkeys', ['/api/v1/auth/passkey/*', '/api/v1/users/me/passkeys/*', '/api/v1/admin/users/:userId/passkeys']],
  ['mail-recovery', ['/api/v1/auth/password-reset/*', '/api/v1/auth/email/*', '/api/v1/users/me/email']],
  ['error-reporting', ['/api/v1/error-reports']],
]

/** Registers every guard of the table. Call before the routes are mounted. */
export function registerFeatureGuards(app: Hono, toggleService: IFeatureToggleService): void {
  for (const [feature, patterns] of FEATURE_GUARDS) {
    const guard = createFeatureGuard(feature, toggleService)
    for (const pattern of patterns) app.use(pattern, guard)
  }
}
