// Slatebase Backend — Composition Root
// Start with: node --experimental-strip-types --env-file=.env src/index.ts (Node.js 22+)
// Or dev mode: tsx watch --env-file=.env src/index.ts

import fs from 'node:fs/promises'
import path from 'node:path'
import { createServer as createHttpServer } from 'node:http'
import { Hono } from 'hono'
import { APP_CONFIG_DEFAULTS, PLUGIN_LIMITS } from '@slatebase/shared-contracts'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { getRequestListener } from '@hono/node-server'

import { ConfigService } from './config/index.js'
import { createLogger, ServerLogStore } from './logger/index.js'
import { VaultReader, VaultManager } from './vault/index.js'
import type { DirectoryTree } from './vault/index.js'
import { VaultRegistry, VaultShareRegistry } from './vault/registry.js'
import { VaultService, VaultAccessControlService, FileConflictError } from './business/index.js'
import { ImportService } from './import/index.js'
import { VaultController, VaultRouteModule, createRouter } from './api/index.js'
import { AuthRouteModule, AuthController } from './api/authRoutes.js'
import { UserController, UserRouteModule } from './api/userRoutes.js'
import { AdminRouteModule } from './api/adminRoutes.js'
import { VaultShareRouteModule } from './api/vaultShareRoutes.js'
import { SessionStore, AuthService } from './auth/index.js'
import { CsrfSecretManager } from './auth/csrf-secret.js'
import { SESSION_COOKIE_NAME } from './auth/cookies.js'
import { createAuthMiddleware, createCsrfMiddleware, createRateLimitMiddleware, createMustChangePasswordMiddleware } from './auth/middleware.js'
import { createSessionWriteRateLimit, resolveWriteRateLimitMode } from './auth/session-write-rate-limit.js'
import { createClientIpMiddleware } from './api/client-ip.js'
import { createRequestIdMiddleware } from './api/request-id.js'
import { RateLimiter } from './auth/ratelimit.js'
import { SseTicketStore } from './auth/sse-ticket-store.js'
import { UserRepository, UserService, RoleService, ensureDefaultAdmin } from './user/index.js'
import { AuditLogger, AuditService } from './audit/index.js'
import { ConversationStore, MessageStore, ChatRateLimiter, ChatService, UnreadStore } from './chat/index.js'
import { ChatController, ChatRouteModule } from './api/chatRoutes.js'

import { FeatureRegistry, FeatureToggleService, FeatureToggleStore, createFeatureGuard } from './feature-toggle/index.js'
import { createAdminFeatureRoutes, createPublicFeatureRoutes } from './api/featureRoutes.js'
import { loadMcpConfig } from './mcp/config.js'
import { TokenStore } from './mcp/token-store.js'
import { McpTokenService } from './mcp/token-service.js'
import { McpAuthenticationError } from './mcp/errors.js'
import { McpRateLimiter } from './mcp/rate-limiter.js'
import { SlidingWindowRateLimiter } from './shared/sliding-window-rate-limiter.js'
import { McpHandlers } from './mcp/handlers.js'
import { McpServerFactory } from './mcp/server-factory.js'
import { createMcpHttpHandler, mcpBodyLimit } from './api/mcpRoutes.js'
import { createMcpTokenRoutes } from './api/mcpTokenRoutes.js'
import { createMcpWellKnownHandler } from './api/mcpWellKnownRoute.js'
import { createOAuthMetadataRoutes } from './api/oauthMetadataRoutes.js'
import { createOAuthRoutes } from './api/oauthRoutes.js'
import { AuthorizationCodeStore } from './oauth/code-store.js'
import { createOAuthAvailability } from './oauth/issuer.js'
import { OAuthService } from './oauth/oauth-service.js'
import { OAuthStore } from './oauth/oauth-store.js'
import { LinkIndexCache, LinkMigrationService, TagRenameService } from './link-index/index.js'
import type { ILinkIndex } from './link-index/index.js'
import { createGraphRoutes } from './api/graphRoutes.js'
import { createMarkdownContentsRoutes } from './api/markdownContentsRoutes.js'
import { MarkdownContentService } from './vault-contents/index.js'
import { createVaultAuthorizationMiddleware } from './api/vault-authorization-middleware.js'
import { InstalledPluginStore, PluginInstaller, PluginService } from './plugin/index.js'
import { createPluginRoutes } from './api/pluginRoutes.js'
import { SnippetStore } from './snippets/index.js'
import { ThemeService } from './themes/index.js'
import { createThemeRoutes } from './api/themeRoutes.js'
import { ThemeStoreCache, ThemeStoreClient, ThemeStoreService, warmThemeStoreCatalog } from './theme-store/index.js'
import { createThemeStoreRoutes, createVaultThemeStoreRoutes } from './api/themeStoreRoutes.js'
import { createSnippetRoutes } from './api/snippetRoutes.js'
import { ReleaseInfoService } from './release-info/index.js'
import { createReleaseRoutes } from './api/releaseRoutes.js'
import { GitHubClient, PluginStoreCache, PluginStoreService, UpdateChecker } from './plugin-store/index.js'
import type { IPluginStoreConfig } from './plugin-store/index.js'
import { createPluginStoreRoutes, createVaultPluginStoreRoutes } from './api/pluginStoreRoutes.js'
import { versionRoutes } from './api/versionRoutes.js'
import { createHealthRoutes } from './api/healthRoutes.js'
import { SearchService, ReplaceService } from './search/index.js'
import { EventReplayBuffer, RateLimiter as SseRateLimiter, ConnectionManager, PresenceService, EventBus, ConnectionLimitError, createUserActivityCheck, publishPresenceChange } from './realtime/index.js'
import type { SseEvent } from './realtime/index.js'
import { createSseRoutes } from './api/sseRoutes.js'
import { createSearchRoutes } from './api/searchRoutes.js'
import { createTagRoutes } from './api/tagRoutes.js'
import { createUploadRoutes } from './api/uploadRoutes.js'
import { createTemplateRoutes } from './api/templateRoutes.js'
import { createStatisticsRoutes } from './api/statisticsRoutes.js'
import { VaultStatisticsService } from './statistics/index.js'
import { TemplateService } from './template/index.js'
import { VersionService } from './version/index.js'
import { createFileVersionRoutes } from './api/fileVersionRoutes.js'
import { TrashService } from './trash/index.js'
import { ActivityStore } from './activity/index.js'
import type { ActivityEventInput } from './activity/types.js'
import { createActivityRoutes } from './api/activityRoutes.js'
import { createTrashRoutes } from './api/trashRoutes.js'
import { CleanupJob } from './cleanup/index.js'
import { OrphanAccountSweep } from './account-sweep/index.js'
import { ErrorReportStore, createBackendTap } from './error-report/index.js'
import { createErrorReportRoutes } from './api/errorReportRoutes.js'
import { PreferencesStore } from './preferences/index.js'
import { createPreferencesRoutes } from './api/preferencesRoutes.js'
import { VaultConfigStore } from './vault-config/index.js'
import { createVaultConfigRoutes } from './api/vaultConfigRoutes.js'
import { PropertyTypeStore, declaredListKeys } from './property-type/index.js'
import { createPropertyTypeRoutes } from './api/propertyTypeRoutes.js'
import { SpellcheckDictionaryStore } from './spellcheck-dictionary/index.js'
import { createSpellcheckDictionaryRoutes } from './api/spellcheckDictionaryRoutes.js'
import { createPropertyRoutes } from './api/propertyRoutes.js'
import { createBasesRoutes } from './api/basesRoutes.js'
import { createPublicShareManagementRoutes, createPublicShareReaderRoutes } from './api/publicShareRoutes.js'
import { AccountSettingsStore } from './account/settings-store.js'
import { MailService } from './account/mail-service.js'
import { AccountRecoveryService } from './account/account-recovery-service.js'
import { PasskeyService } from './account/passkey-service.js'
import { isAllowedOrigin, resolveRelyingParty, resolveMailBaseUrl } from './account/origin.js'
import { createAccountRoutes } from './api/accountRoutes.js'
import { createPasskeyRoutes } from './api/passkeyRoutes.js'
import { createAccountSettingsRoutes } from './api/accountSettingsRoutes.js'
import { createCreatorAuthorizer, createPublicShareService, createPublicShareStore, createPublicShareVaultAccess } from './public-share/index.js'
import { createGitSyncVaultCleanup, createUserDeletionHook, createVaultDeletionHook } from './deletion-hooks.js'
import { WelcomeVaultService } from './welcome-vault/index.js'
import { createWelcomeVaultRoutes, deduplicateVaultName } from './api/welcomeVaultRoutes.js'
import { ModuleSecretKeyManager, ModuleSecretStore } from './shared-secrets/index.js'
import { KeychainService } from './keychain/index.js'
import { TimelineService, TimelineEditor, TimelineConfigStore, TimelineOwnerData, migrateTimelineToOwners, PlaceCache, createGeocoder, createTimelineSecrets, createTimelineVaultAccess } from './timeline/index.js'
import { getVersion } from './version.js'
import { createTimelineRoutes } from './api/timelineRoutes.js'
import { OwnTracksService, OwnTracksConfigStore, OwnTracksOwnerData, migrateOwnTracksToOwners, PointStore as OwnTracksPointStore, KnownPlaceStore as OwnTracksPlaceStore, createOwnTracksSecrets, createOwnTracksVaultAccess, createDailyNotePathResolver, markdownPathsOf, LEAFLET_PLUGIN_ID, withNumberedPins } from './owntracks/index.js'
import { createOwnTracksRoutes } from './api/owntracksRoutes.js'
import { WhatsAppService, WhatsAppConfigStore, WhatsAppOwnerData, WHATSAPP_LIMITS } from './whatsapp/index.js'
import { createWhatsAppRoutes } from './api/whatsappRoutes.js'
import { createKeychainRoutes } from './api/keychainRoutes.js'
import { AppConfigService, DeviationReporter, NoteConfigService, DEFAULT_DAILY_NOTE_FORMAT, createUserIgnoreResolver } from './obsidian-config/index.js'
import { createAppConfigRoutes } from './api/appConfigRoutes.js'
import { createAppearanceConfigRoutes } from './api/appearanceConfigRoutes.js'
import { AppearanceConfigService } from './obsidian-config/appearance-config.js'
import { createGraphConfigRoutes } from './api/graphConfigRoutes.js'
import { GraphConfigService } from './obsidian-config/graph-config.js'
import { createBookmarksConfigRoutes } from './api/bookmarksConfigRoutes.js'
import { createHotkeysConfigRoutes } from './api/hotkeysConfigRoutes.js'
import { createWorkspacesConfigRoutes } from './api/workspacesConfigRoutes.js'
import { WorkspacesConfigService } from './obsidian-config/workspaces-config.js'
import { HotkeysConfigService } from './obsidian-config/hotkeys-config.js'
import { createPagePreviewConfigRoutes } from './api/pagePreviewConfigRoutes.js'
import { createCommandPaletteConfigRoutes } from './api/commandPaletteConfigRoutes.js'
import { CommandPaletteConfigService } from './obsidian-config/command-palette-config.js'
import { PagePreviewConfigService } from './obsidian-config/page-preview-config.js'
import { createExplorerSortConfigRoutes } from './api/explorerSortConfigRoutes.js'
import { ExplorerSortConfigService } from './obsidian-config/explorer-sort-config.js'
import { BookmarksConfigService } from './obsidian-config/bookmarks-config.js'
import { GitSyncConfigStore, GitSyncStatusStore, GitCli, GitSyncEngine, GIT_SYNC_SECRET_MODULE_ID, GitSyncScheduler, SshKeyGenerator, SyncSideEffects } from './git-sync/index.js'
import { createGitSyncRoutes } from './api/gitSyncRoutes.js'
import { MailImportConfigStore, MailImportStatusStore, ImapClient, MailNoteWriter, MailImportEngine, MailImportScheduler, MailCredentialResolver, ImportedMessageStore, MailOAuthService, MailOAuthProviderStore, MailOAuthStateStore, MailImportOwnerData, migrateMailImportToOwners, MAIL_IMPORT_SECRET_MODULE_ID } from './mail-import/index.js'
import { createMailOAuthRoutes } from './api/mailOAuthRoutes.js'
import { CalendarAccountStore, CalendarCache, CalendarService, GoogleCalendarProvider, CalendarOAuthProviderStore, CalendarOAuthStateStore, CalendarOAuthService, CalendarOwnerData, migrateCalendarToOwners, CALENDAR_SECRET_MODULE_ID } from './calendar/index.js'
import { createCalendarRoutes } from './api/calendarRoutes.js'
import { createMailImportRoutes } from './api/mailImportRoutes.js'

import { loadTranscriptionConfig, TranscriptionService, WhisperClient } from './transcription/index.js'
import { createTranscriptionRoutes } from './api/transcriptionRoutes.js'

// --- Composition Root ---

// 1. Config + Logger
const config = new ConfigService()
const logger = createLogger(config)
const serverConfig = config.getServerConfig()

// 1a. Error report store (browser errors for the bot/admin; files under data/error-reports)
const errorReportRetentionDays = (() => {
  const raw = Number(process.env['SLATEBASE_ERROR_REPORTS_RETENTION_DAYS'])
  return Number.isInteger(raw) && raw >= 1 && raw <= 90 ? raw : 14
})()
const errorReportStore = new ErrorReportStore({ dir: path.join(serverConfig.dataDir, 'error-reports') })

// 1b. Server Log Store (file persistence for admin log viewer)
const serverLogStore = new ServerLogStore(serverConfig.dataDir)
logger.setLogStore(serverLogStore)

// 1c. Feature Toggle System
const featureRegistry = new FeatureRegistry()
featureRegistry.register({ name: 'obsidian-plugin-compat', description: 'Obsidian Community Plugin Compatibility Layer', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'obsidian-theme-store', description: 'Community-Store für Obsidian-Themes (Katalog, Installation, Updates; lädt von GitHub)', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'chat', description: 'Echtzeit-Chat zwischen Benutzern', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'chat-video', description: 'Video-Anrufe im Chat (Eins-zu-eins, direkt zwischen den Browsern per WebRTC, ohne Speicherung; im eigenen Netz ohne TURN-Server)', defaultEnabled: false, type: 'hot' })
featureRegistry.register({ name: 'mcp', description: 'AI Context Server (MCP Integration)', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'mcp-oauth', description: 'OAuth-Anmeldung für MCP-Clients (z. B. claude.ai) statt manueller Tokens (benötigt MCP und eine Issuer-URL)', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'git-sync', description: 'Git-Synchronisation von Vaults mit externen Remotes', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'error-reporting', description: 'Fehlerbericht — Fehler und Warnungen des Browsers (ohne Notizinhalte) in einer Logdatei auf dem Server sammeln, damit sie ausgewertet werden können', defaultEnabled: false, type: 'hot' })
featureRegistry.register({ name: 'companion', description: 'Virtuelles Wesen (Companion) mit Erinnerungen', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'mail-import', description: 'IMAP-Mail-Import als Markdown-Notizen', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'calendar', description: 'Kalender-Ansicht mit Google Calendar (nur lesen, OAuth)', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'voice-transcription', description: 'Diktieren / Spracherkennung via self-hosted Whisper (rechenintensiv, GPU empfohlen)', defaultEnabled: false, type: 'cold' })
featureRegistry.register({ name: 'bases', description: 'Bases — filterbare, editierbare Tabellen über die Vault-Metadaten', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'public-shares', description: 'Öffentliche Freigabe-Links — Notizen per Link für Personen ohne Konto lesbar machen (Inhalte verlassen den Server)', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'timeline', description: 'Timeline — Google-Maps-Verlauf (Timeline.json) als Markdown-Dateien je Tag importieren und zusammenführen', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'owntracks', description: 'OwnTracks — Standortdaten vom Handy empfangen und als Orte pro Tag in Markdown-Dateien und die Daily Note schreiben', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'whatsapp', description: 'WhatsApp — das Telefon verbinden (QR-Code), Chats ansehen und Nachrichten in einen eigenen Vault importieren (inoffiziell, kann zur Sperre der Nummer führen)', defaultEnabled: true, type: 'cold' })
featureRegistry.register({ name: 'passkeys', description: 'Anmeldung mit Passkeys (WebAuthn) als Alternative zum Passwort', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'mail-recovery', description: 'Passwort zurücksetzen per Mail und Bestätigung der Mail-Adresse (benötigt SMTP)', defaultEnabled: true, type: 'hot' })
featureRegistry.register({ name: 'activity-timeline', description: 'Aktivitätszeitleiste — chronologische Vault-Aktivität als Tab und Seitenleiste', defaultEnabled: true, type: 'cold' })

const featureToggleStore = new FeatureToggleStore(serverConfig.dataDir, logger)
const persistedFeatureState = await featureToggleStore.load()

const featureToggleService = new FeatureToggleService(featureRegistry, config.getFeaturesConfig(), persistedFeatureState)
logger.setIssueSink(createBackendTap(errorReportStore, () => featureToggleService.isEnabled('error-reporting')))
featureToggleService.setPersistCallback(async (toggles) => {
  try {
    await featureToggleStore.save(toggles)
  } catch (error) {
    // The service keeps the in-memory state and ignores this rejection; without a log line a toggle
    // that silently stops surviving restarts would go unnoticed.
    logger.warn('Could not save the feature toggles to features.json; the change is lost on restart', { error: error instanceof Error ? error.message : String(error) })
    throw error
  }
})

// 2. Data Layer: VaultReader, VaultManager, VaultRegistry, VaultShareRegistry
const vaultReader = new VaultReader(logger)
const vaultManager = new VaultManager(logger)
const vaultRegistry = new VaultRegistry(serverConfig.dataDir, logger)
const vaultShareRegistry = new VaultShareRegistry(serverConfig.dataDir)

// 2b. Data Layer: UserRepository, SessionStore, AuditLogger
const userRepository = new UserRepository(serverConfig.dataDir)
const sessionStore = new SessionStore(serverConfig.dataDir, logger)
const auditLogger = new AuditLogger(serverConfig.dataDir, logger)

/** How often the SessionStore sweeps expired session files from disk (1 hour). */
const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

// 3. Business Layer: AuditService, AuthService, UserService, RoleService, VaultAccessControlService
const auditService = new AuditService(auditLogger)

const csrfSecretManager = new CsrfSecretManager(serverConfig.dataDir, logger)
const csrfSecret = await csrfSecretManager.loadOrCreate()

// --- Production Secrets Startup Warnings (R7.1) ---
// Clearly visible warn-level messages when secrets are not configured via environment
// variables. File-based fallback works but is fragile (not portable across containers,
// lost when data volume is recreated).
if (!process.env['SLATEBASE_CSRF_SECRET']) {
  logger.warn(
    'SLATEBASE_CSRF_SECRET is not set — using file-based or auto-generated secret. ' +
    'Sessions will be invalidated if the secret is lost (container rebuild, volume reset). ' +
    'Set this environment variable in production for stable session persistence.',
  )
}
// --- Module Secret Key Manager (git-sync, mail-import) ---
const moduleSecretKeyManager = new ModuleSecretKeyManager(serverConfig.dataDir, logger)
await moduleSecretKeyManager.loadOrCreate()
const moduleSecretStore = new ModuleSecretStore(serverConfig.dataDir, moduleSecretKeyManager, logger)
const keychainService = new KeychainService(moduleSecretStore)

if (!process.env['SLATEBASE_MODULE_SECRET_KEY']) {
  logger.warn(
    'SLATEBASE_MODULE_SECRET_KEY is not set — git-sync/mail-import credentials are encrypted with an ' +
    'auto-generated key. Credentials will be unreadable if the key is lost (container rebuild, volume reset). ' +
    'Set this environment variable in production for stable credential persistence.',
  )
}

const sessionDurationMs = serverConfig.sessionDurationHours * 60 * 60 * 1000
const maxLifetimeMs = serverConfig.sessionMaxLifetimeDays * 24 * 60 * 60 * 1000
const authService = new AuthService(sessionStore, userRepository, logger, csrfSecret, auditService, sessionDurationMs, maxLifetimeMs)

const checkVaultOwnership = async (userId: string): Promise<boolean> => {
  const entries = await vaultRegistry.load()
  return entries.some((e) => e.ownerId === userId)
}

// MCP config (loaded early to wire onUserInvalidated callback)
const mcpConfig = loadMcpConfig(config)

// Mutable reference for MCP token invalidation hook (set after MCP module init)
let mcpTokenInvalidator: ((userId: string) => Promise<void>) | undefined

const onUserInvalidated = async (userId: string): Promise<void> => {
  if (mcpTokenInvalidator !== undefined) {
    await mcpTokenInvalidator(userId)
  }
}

// Mutable reference for welcome vault hook (set after VaultService init)
// eslint-disable-next-line prefer-const
let welcomeVaultCreator: ((userId: string, language: 'de' | 'en') => Promise<void>) | undefined

const onUserCreated = async (userId: string, language: 'de' | 'en'): Promise<void> => {
  if (welcomeVaultCreator !== undefined) {
    await welcomeVaultCreator(userId, language)
  }
}

// Closure: `publicShareService` is a `const` declared further down, only read when a user is deleted.
const onUserDeleted = createUserDeletionHook({ getPublicShareService: () => publicShareService, getMailImportOwnerData: () => mailImportOwnerData, getCalendarOwnerData: () => calendarOwnerData, getTimelineOwnerData: () => timelineOwnerData, getOwnTracksOwnerData: () => ownTracksOwnerData, getWhatsAppOwnerData: () => whatsAppOwnerData })

const userService = new UserService(userRepository, sessionStore, logger, checkVaultOwnership, auditService, onUserInvalidated, onUserCreated, onUserDeleted)
const roleService = new RoleService(userRepository, sessionStore, logger, auditService)

const vaultAccessControl = new VaultAccessControlService(vaultRegistry, vaultShareRegistry, userRepository, logger, auditService)

// 3b. Chat Data Layer
const conversationStore = new ConversationStore(serverConfig.dataDir, logger)
const messageStore = new MessageStore(serverConfig.dataDir, logger)
const unreadStore = new UnreadStore(serverConfig.dataDir, logger)

// 3c. Chat Business Layer
const chatRateLimiter = new ChatRateLimiter()
const chatService = new ChatService(conversationStore, messageStore, unreadStore, userRepository, logger)

// 4. VaultService (extend existing vault setup with share registry and user repository)
const vaultPathResolver = (vaultId: string): string | null => {
  const entry = vaultRegistry.findById(vaultId)
  return entry ? entry.storagePath : null
}

// Create version and trash services before VaultService (it uses them during file saves)
const versionService = new VersionService(vaultPathResolver, config.getVersionsConfig().maxPerFile, logger)
const trashService = new TrashService(
  (vaultId: string) => {
    const entry = vaultRegistry.findById(vaultId)
    if (!entry) throw new Error(`Vault not found: ${vaultId}`)
    return entry.storagePath
  },
  logger,
)

// Activity timeline store — same per-vault path resolver as the trash service.
// Only wired into the mutation hooks + routes when the feature is enabled (below).
const activityStore = new ActivityStore(
  (vaultId: string) => {
    const entry = vaultRegistry.findById(vaultId)
    if (!entry) throw new Error(`Vault not found: ${vaultId}`)
    return entry.storagePath
  },
  logger,
)
const activityEnabled = featureToggleService.isEnabled('activity-timeline')

const vaultService = new VaultService(vaultManager, vaultReader, config, logger, vaultRegistry, vaultShareRegistry, userRepository, auditService, trashService, versionService)
const importService = new ImportService(vaultManager, config, logger)

// Public share links: read-only links for people without an account. The service always runs
// (links must follow renames/deletions even while the feature is off); only the routes are gated.
const publicShareService = createPublicShareService({
  store: createPublicShareStore(path.join(serverConfig.dataDir, 'public-shares.json'), (error) => {
    logger.warn('Public share store unreadable', { error: error instanceof Error ? error.message : String(error) })
  }),
  onTouchError: (error) => {
    logger.warn('Could not store the last access time of a public share link', { error: error instanceof Error ? error.message : String(error) })
  },
  vault: createPublicShareVaultAccess({
    vaultService,
    getVaultRoot: (vaultId) => vaultManager.getVault(vaultId)?.info.path ?? null,
    logger,
  }),
  isCreatorAuthorized: createCreatorAuthorizer({
    checkWriteAccess: (vaultId, userId) => vaultAccessControl.checkWriteAccess(vaultId, userId),
    userExists: async (userId) => (await userRepository.findById(userId)) !== null,
  }),
})

// 4a. Welcome Vault Service (wires onUserCreated callback)
const welcomeVaultService = new WelcomeVaultService(
  vaultService,
  config.getWelcomeVaultConfig(),
  logger,
  serverConfig.templatesDir,
)
welcomeVaultCreator = async (userId: string, language: 'de' | 'en'): Promise<void> => {
  // Deduplicate vault name (VaultService enforces name uniqueness per owner)
  const welcomeVaultConfig = config.getWelcomeVaultConfig()
  const baseName = welcomeVaultConfig.name[language]
  const allVaults = await vaultService.getVaultList(userId)
  const existingNames = allVaults.filter((v) => v.ownerId === userId).map((v) => v.name)
  const deduplicatedName = deduplicateVaultName(baseName, existingNames)

  const result = await welcomeVaultService.createWelcomeVault(userId, language, deduplicatedName)
  if (result?.incomplete !== undefined) {
    logger.warn('Welcome vault is incomplete', { vaultId: result.vaultId, note: result.incomplete.note })
  }
  // After welcome vault creation: initialize link index so Knowledge Graph is available
  if (result) {
    const linkIndex = linkIndexCache.createFresh(result.vaultId, result.storagePath, result.vaultName)
    linkIndex.rebuild().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('Failed to build link index for welcome vault', { vaultId: result.vaultId, error: message })
    })
  }
}

// 4c. MCP Module (conditional on config)
let mcpTokenService: McpTokenService | undefined
let mcpTokenRoutes: ReturnType<typeof createMcpTokenRoutes> | undefined
let mcpHttpHandler: ReturnType<typeof createMcpHttpHandler> = null
let mcpRateLimiter: McpRateLimiter | undefined
let oauthService: OAuthService | undefined

if (featureToggleService.isEnabled('mcp')) {
  const tokenStore = new TokenStore(serverConfig.dataDir, logger)
  await tokenStore.loadIndex()

  // MCP OAuth (authorization server for the MCP endpoint). `getOAuthUrls` is defined further
  // down next to the account settings it reads; it is only called per request, after start-up.
  const oauthStore = new OAuthStore(serverConfig.dataDir, logger)
  await oauthStore.load()
  oauthService = new OAuthService({
    store: oauthStore,
    codes: new AuthorizationCodeStore(),
    logger,
    auditService,
    getUrls: () => getOAuthUrls(),
  })

  mcpTokenService = new McpTokenService(tokenStore, mcpConfig, logger, auditService)
  mcpRateLimiter = new McpRateLimiter(mcpConfig.rateLimit)
  // Caps how often a session can hit POST /mcp/tokens — otherwise bounded only
  // by the 10-active-token cap, which a create/revoke loop can cycle past.
  const mcpTokenCreationRateLimiter = new SlidingWindowRateLimiter(10, 15 * 60_000)

  const mcpHandlers = new McpHandlers({
    vaultService,
    vaultAccessControl,
    vaultReader,
    logger,
    mcpConfig,
  })

  // The user (and OAuth scope) of a session is bound per server in createServer(tokenContext);
  // there is no process-wide user.
  const mcpServerFactory = new McpServerFactory({
    handlers: mcpHandlers,
    toolHandlerDeps: {
      vaultService,
      vaultAccessControl,
      logger,
      mcpConfig,
      // Closure: userIgnoreResolver is declared further down (4g), like linkMigrationService below.
      userIgnore: (vaultId: string) => userIgnoreResolver(vaultId),
      // Closure: linkIndexCache is declared further down, like linkMigrationService below.
      linkIndexResolver: (vaultId: string) => linkIndexCache.getAsync(vaultId),
      isBasesEnabled: () => featureToggleService.isEnabled('bases'),
      // Closure: propertyTypeStore is declared further down, like linkIndexCache above.
      listKeysFor: (vaultId: string) => declaredListKeys(propertyTypeStore, vaultId, logger),
      errorReports: {
        service: errorReportStore,
        isAdmin: async (userId: string) => (await userRepository.findById(userId))?.role === 'admin',
      },
      // Closure, not a direct reference: linkMigrationService is a `const`
      // declared further down (4g2) — this MCP block (4c) runs first, but the
      // arrow function body itself isn't evaluated until a move_file/
      // rename_file call actually happens, well after the whole module has
      // finished initializing.
      migrateLinks: (vaultId, oldPath, newPath, oldTree) =>
        linkMigrationService.migrateLinks(vaultId, oldPath, newPath, oldTree),
      // Closure, not a direct reference: `linkIndexHook` is a `const` declared
      // further down (4h) — see the note on migrateLinks above.
      linkIndexHook: {
        onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
        onFileDeleted: (vaultId, filePath) => linkIndexHook.onFileDeleted(vaultId, filePath),
        onFileRenamed: (vaultId, oldPath, newPath) => linkIndexHook.onFileRenamed(vaultId, oldPath, newPath),
      },
      // Closure, not a direct reference: `eventBus` is a `const` declared
      // further down (4d) — this MCP block (4c) runs first, but the arrow
      // function body isn't evaluated until a write/delete/move/rename tool
      // call actually happens, well after the whole module has finished
      // initializing. No excludeUserId: unlike a REST write, an MCP write has
      // no browser session that already applied the change locally — the
      // calling user's own open tabs need the refresh too.
      publishVaultChange: async (vaultId, action, path, userId) => {
        const user = await userRepository.findById(userId)
        const username = user ? (user.displayName || user.username) : 'MCP'
        const target = { kind: 'users' as const, userIds: await vaultAccessControl.getUsersWithAccess(vaultId) }
        eventBus.publish({
          type: 'vault:change',
          payload: { vaultId, action, path, userId, username },
          target,
        })
      },
      // Record timeline activity for MCP writes (second entry point). Resolves
      // the username asynchronously; fire-and-forget, never blocks the tool.
      // No-op unless the activity-timeline feature is enabled.
      recordActivity: activityEnabled
        ? (vaultId, event) => {
            void (async () => {
              try {
                const user = await userRepository.findById(event.userId)
                const username = user ? (user.displayName || user.username) : 'MCP'
                if (event.type === 'note.moved') {
                  await activityStore.record(vaultId, { type: 'note.moved', path: event.path, oldPath: event.oldPath, user: username, origin: 'mcp' })
                } else {
                  await activityStore.record(vaultId, { type: event.type, path: event.path, user: username, origin: 'mcp' })
                }
              } catch (error) {
                // Recording is a side effect and must not fail the tool call, but a lost event is worth a log line.
                logger.warn('Could not record an MCP activity event', { vaultId, error: error instanceof Error ? error.message : String(error) })
              }
            })()
          }
        : undefined,
    },
    logger,
  })

  mcpHttpHandler = createMcpHttpHandler({
    tokenService: mcpTokenService,
    rateLimiter: mcpRateLimiter,
    serverFactory: mcpServerFactory,
    logger,
    allowedOrigins: serverConfig.allowedOrigins,
    maxBodyBytes: mcpBodyLimit(mcpConfig.maxFileSize),
    // Sessions of a revoked/expired token (or of an OAuth grant while OAuth is off) are closed by
    // the transport's periodic sweep. Manual tokens carry no scope, OAuth grants always do.
    isTokenActive: async (context) => context.scope === undefined
      ? mcpTokenService!.isTokenActive(context.tokenId)
      : (await getOAuthUrls()) !== null && oauthService!.isGrantActive(context.tokenId),
    // Grants only count while OAuth is usable: with the feature off or no valid issuer an access
    // token is refused at once, even if revoking the grants failed or is still running.
    validateOAuthToken: async (rawToken: string) => {
      if ((await getOAuthUrls()) === null) throw new McpAuthenticationError('INVALID_TOKEN')
      return oauthService!.validateAccessToken(rawToken)
    },
    getResourceMetadataUrl: async () => (await getOAuthUrls())?.protectedResourceMetadata ?? null,
  })
  mcpTokenRoutes = createMcpTokenRoutes({ tokenService: mcpTokenService, logger, tokenCreationRateLimiter: mcpTokenCreationRateLimiter })

  // Wire the MCP token invalidation hook
  mcpTokenInvalidator = async (userId: string) => {
    await mcpTokenService!.invalidateAllForUser(userId)
    await oauthService!.revokeAllForUser(userId)
  }

  logger.info('MCP server initialized', { rateLimit: mcpConfig.rateLimit, maxTokensPerUser: mcpConfig.maxTokensPerUser })
} else {
  logger.info('MCP server disabled')
}

// 4d. Link Index Module — lazy-loaded per vault, LRU-bounded so memory tracks
// the number of vaults actually in use rather than the total vault count.
const linkIndexMaxLoaded = process.env['SLATEBASE_LINK_INDEX_MAX_LOADED'] !== undefined
  ? Number(process.env['SLATEBASE_LINK_INDEX_MAX_LOADED'])
  : undefined
const linkIndexCache = new LinkIndexCache({
  vaultRegistry,
  logger,
  ...(linkIndexMaxLoaded !== undefined && Number.isFinite(linkIndexMaxLoaded) ? { maxLoaded: linkIndexMaxLoaded } : {}),
})

// 4e. Plugin Module
const pluginStore = new InstalledPluginStore(serverConfig.dataDir, (vaultId) => vaultRegistry.findById(vaultId)?.storagePath ?? null)
const pluginInstaller = new PluginInstaller(pluginStore)

// 4e2. CSS Snippet Module
const snippetStore = new SnippetStore()

// 4f. Plugin Store Module (Community Plugin Store)
const pluginStoreConfig: IPluginStoreConfig = {
  ...(process.env['SLATEBASE_GITHUB_TOKEN'] ? { githubToken: process.env['SLATEBASE_GITHUB_TOKEN'] } : {}),
  cacheTtlPluginList: (config as unknown as { pluginStore?: { cacheTtl?: number } }).pluginStore?.cacheTtl ?? 3600000,
  cacheTtlManifest: 900000,
  maxAssetSize: (config as unknown as { pluginStore?: { maxAssetSize?: number } }).pluginStore?.maxAssetSize ?? PLUGIN_LIMITS.maxAssetBytes,
  maxTotalDownloadSize: PLUGIN_LIMITS.maxTotalDownloadBytes,
  autoCheckInterval: (config as unknown as { pluginStore?: { autoCheckInterval?: number } }).pluginStore?.autoCheckInterval ?? 86400000,
}
const pluginStoreCache = new PluginStoreCache(pluginStoreConfig, serverConfig.dataDir, logger)
await pluginStoreCache.load()
const githubClient = new GitHubClient(pluginStoreConfig, logger)
const pluginStoreService = new PluginStoreService(githubClient, pluginStoreCache, pluginStore, logger)
const updateChecker = new UpdateChecker(
  pluginStoreService,
  pluginStoreCache,
  pluginStoreConfig,
  serverConfig.dataDir,
  async () => (await vaultRegistry.load()).map((entry) => entry.id),
  logger,
)

// 4g. Search Module
// "Excluded files" (app.json userIgnoreFilters) stay out of search and the graph, as in Obsidian.
// appConfigService is declared further down; the resolver only runs after startup.
const userIgnoreResolver = createUserIgnoreResolver((vaultId) => vaultRegistry.findById(vaultId)?.storagePath, { get: (path, id) => appConfigService.get(path, id), patch: (path, patch) => appConfigService.patch(path, patch) }, logger)
const searchService = new SearchService(vaultService, vaultAccessControl, logger, (vaultId) => linkIndexCache.getAsync(vaultId), userIgnoreResolver)
const replaceService = new ReplaceService(vaultService, logger, (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) })

// 4g2. Link Migration Module (getLinkIndex is a hoisted function declaration, defined below)
// Links are rewritten only if the vault's app.json says so (alwaysUpdateLinks, Obsidian's "Automatically update internal links").
// appConfigService is declared further down; the closure only runs after startup.
const linkMigrationService = new LinkMigrationService(vaultService, searchService, getLinkIndex, logger, async (vaultId) => {
  const fallback = APP_CONFIG_DEFAULTS.alwaysUpdateLinks
  const entry = vaultRegistry.findById(vaultId)
  if (entry === null) return fallback
  try {
    const value = (await appConfigService.get(entry.storagePath, vaultId))['alwaysUpdateLinks']
    return typeof value === 'boolean' ? value : fallback
  } catch (error) {
    logger.warn('Could not read alwaysUpdateLinks from app.json; using the default', {
      vaultId, fallback, error: error instanceof Error ? error.message : String(error),
    })
    return fallback
  }
})

// 4h. Realtime Services (SSE)
const sseConfig = config.getSseConfig()
const replayBuffer = new EventReplayBuffer({ bufferSize: sseConfig.replayBufferSize, ttlMs: sseConfig.replayTtl })
const sseRateLimiter = new SseRateLimiter({ maxPerSecond: 10 })
const realtimeConnectionManager = new ConnectionManager(
  {
    maxConnections: sseConfig.maxConnections,
    maxPerUser: sseConfig.maxPerUser,
    heartbeatInterval: sseConfig.heartbeatInterval,
    // A deleted or suspended account must not keep receiving chat messages on a stream it opened earlier.
    isUserActive: createUserActivityCheck(userRepository, async (userId: string) => {
      try {
        await fs.access(path.join(serverConfig.dataDir, 'users', `${userId}.json`))
        return false
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT'
      }
    }),
  },
  logger,
)

const presenceService = new PresenceService({
  logger,
  gracePeriodMs: 60000,
  conversationAccessor: {
    async getUsersWithSharedConversations(userId: string): Promise<string[]> {
      const conversations = await conversationStore.findByParticipant(userId)
      const userIds = new Set<string>()
      for (const conv of conversations) {
        if (conv.archived) continue
        for (const participantId of conv.participants) {
          if (participantId !== userId) {
            userIds.add(participantId)
          }
        }
      }
      return Array.from(userIds)
    },
    async getUsername(userId: string): Promise<string | undefined> {
      const user = await userRepository.findById(userId)
      if (!user) return undefined
      return user.displayName || user.username
    },
  },
})
const eventBus = new EventBus({
  connectionManager: realtimeConnectionManager,
  replayBuffer,
  rateLimiter: sseRateLimiter,
  logger,
  batchWindow: sseConfig.batchWindow,
  batchMax: sseConfig.batchMax,
})

// Wire ConnectionManager callbacks to PresenceService
realtimeConnectionManager.onUserConnected((userId) => presenceService.markOnline(userId))
realtimeConnectionManager.onUserDisconnected((userId) => presenceService.startGracePeriod(userId))

// Publish presence:update events on status changes
presenceService.onStatusChange((userId, status) => { void publishPresenceChange(presenceService, eventBus, logger, userId, status) })

// Start heartbeat
realtimeConnectionManager.startHeartbeat()

// Wire EventBus to ChatService for realtime message/unread push
chatService.setEventBus(eventBus)

/**
 * Returns the link index for a given vault, lazily creating and loading it on
 * first access. Undefined only if the vault doesn't exist in the registry.
 */
function getLinkIndex(vaultId: string): ILinkIndex | undefined {
  return linkIndexCache.get(vaultId)
}

// Account recovery (mail) and passkeys
const accountSettingsStore = new AccountSettingsStore(serverConfig.dataDir, moduleSecretStore)
const mailService = new MailService(accountSettingsStore, logger)
const getAllowedOrigins = (): readonly string[] => config.getServerConfig().allowedOrigins
const accountRecoveryService = new AccountRecoveryService({
  userRepository,
  mailService,
  settings: accountSettingsStore,
  authService,
  getAllowedOrigins,
  isEnabled: () => featureToggleService.isEnabled('mail-recovery'),
  logger,
  auditService,
})
// MCP OAuth: resolves the issuer-derived URLs while the feature is on and an issuer is configured.
const getOAuthUrls = createOAuthAvailability({ featureToggleService, settings: accountSettingsStore, getAllowedOrigins })
const passkeyService = new PasskeyService({ userRepository, authService, logger, auditService })
await passkeyService.loadIndex()
const resolvePasskeyRelyingParty = async (originHeader: string | undefined) => {
  if (!featureToggleService.isEnabled('passkeys')) return null
  const { passkeyRpId } = await accountSettingsStore.get()
  return resolveRelyingParty(originHeader, getAllowedOrigins(), passkeyRpId)
}

// 5. Controllers
const sseTicketStore = new SseTicketStore()
const vaultController = new VaultController(vaultService, logger, importService, userRepository, vaultAccessControl, vaultShareRegistry)
const authController = new AuthController(
  authService,
  logger,
  userRepository,
  {
    trustedProxies: serverConfig.trustedProxies,
    cookieSecureMode: serverConfig.cookieSecure,
    sessionMaxLifetimeDays: serverConfig.sessionMaxLifetimeDays,
  },
  sseTicketStore,
)
// Same thresholds as the login rate limiter (5 attempts / 15 minutes) — caps
// how many times a hijacked or CSRF-forged session can try to brute-force
// the current password via PUT /users/me/password.
const passwordChangeRateLimiter = new SlidingWindowRateLimiter(5, 15 * 60_000)
const userController = new UserController(userService, logger, passwordChangeRateLimiter)
const chatController = new ChatController(chatService, chatRateLimiter, logger, userRepository)

// Wire EventBus to VaultController for vault:change events
vaultController.setEventBus(eventBus)

// Wire the activity store into the VaultController when the feature is enabled,
// so file create/edit/delete/move record timeline events.
if (activityEnabled) {
  vaultController.setActivityService(activityStore)
}

// 6. Route Modules
const routeModules = [
  new VaultRouteModule(vaultController),
  new AuthRouteModule(authController),
  new UserRouteModule(userController),
  new AdminRouteModule({
    userService,
    roleService,
    authService,
    auditService,
    configService: config,
    logger,
    serverLogStore,
  }),
  new VaultShareRouteModule(vaultAccessControl, vaultService, logger, vaultShareRegistry, userRepository),
  new ChatRouteModule(chatController),
  createGraphRoutes({ getLinkIndex, accessControl: vaultAccessControl, vaultRegistry, logger, userIgnore: userIgnoreResolver }),
  createMarkdownContentsRoutes({ markdownContentService: new MarkdownContentService(vaultService, logger), logger }),
]
const router = createRouter(routeModules)

// --- Readiness state (for GET /readyz) ---
// Flipped once the corresponding load completes further down, in the
// "Initialize & Start Server" section.
let sessionIndexReady = false
let vaultRegistryReady = false
const isReady = (): boolean => sessionIndexReady && vaultRegistryReady

// --- Hono App ---

const app = new Hono()

// CORS middleware
// `/.well-known/mcp.json` is public, unauthenticated MCP discovery metadata that
// external MCP clients (e.g. Claude connectors) need to fetch cross-origin, so it
// always allows the requesting origin regardless of `allowedOrigins`.
app.use(
  '*',
  cors({
    origin: (origin, c) => {
      if (c.req.path === '/.well-known/mcp.json' || c.req.path.startsWith('/.well-known/oauth-')) return origin || '*'
      // Read the live config per request (not the start-up `serverConfig`
      // snapshot) so an admin's allowedOrigins change via PUT /admin/config
      // applies without a server restart — same per-request pattern the proxy
      // allowlist uses.
      return isAllowedOrigin(origin, config.getServerConfig().allowedOrigins) ? origin : null
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
  }),
)

// Security headers (CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, HSTS, ...).
// `crossOriginResourcePolicy` is disabled because the frontend and this API run on
// different origins by design (see `allowedOrigins`) — `same-origin` CORP would
// block cross-origin <img> loads of vault files served from here.
// Content-Security-Policy: explicit directives per resource type.
// - `blob:` in scriptSrc: plugin bundles execute via Blob URL + dynamic import()
// - `'unsafe-eval'` + `'wasm-unsafe-eval'` in scriptSrc: plugins are trust-on-install
//   (see docs/SECURITY-AUDIT.md A08) and the install-time scanner already detects and warns
//   about eval/new Function usage rather than blocking it — several real, popular
//   community plugins (Templater's WASM engine, Excalidraw, Kanban) rely on eval/Function/
//   WebAssembly internally. Blocking it via CSP breaks them without adding a real boundary:
//   a plugin already has full same-origin DOM/fetch/storage access either way.
// - `'unsafe-inline'` in styleSrc: plugin CSS injection uses <style> tags
// - `data:` + `https:` in imgSrc: inline images and external images in notes; `blob:` for images the
//   app fetched with the session itself (WhatsApp avatars and media)
// - `data:` + `https:` in fontSrc: plugins load webfonts from their own CDN of choice (e.g.
//   the Excalidraw plugin pulls from unpkg.com) — same latitude already given to imgSrc;
//   `data:` additionally covers a plugin embedding its own font inline as a base64 URI
//   (e.g. Excalidraw's bundled "Excalifont" handwriting font)
// - `https:` in frameSrc: Canvas link-node iframes embed external URLs
// - `crossOriginResourcePolicy: false`: frontend and backend run on different origins
//   (allowedOrigins config) — `same-origin` CORP would block <img src> loads from
//   the raw-file endpoint.
app.use(
  '*',
  secureHeaders({
    crossOriginResourcePolicy: false,
    strictTransportSecurity: 'max-age=63072000; includeSubDomains',
    xContentTypeOptions: 'nosniff',
    referrerPolicy: 'strict-origin-when-cross-origin',
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "blob:", "'unsafe-eval'", "'wasm-unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      // blob: for audio/video the WhatsApp view fetched itself (an <audio>/<video> cannot send the session)
      mediaSrc: ["'self'", "blob:"],
      fontSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"],
      frameSrc: ["'self'", "https:"],
      // blob: lets the PDF viewer embed a PDF it fetched itself in an <object>
      objectSrc: ["'self'", "blob:"],
      frameAncestors: ["'none'"],
    },
  }),
)

// Auth middleware (skips login endpoint internally)
const rateLimiter = new RateLimiter()
const authMiddleware = createAuthMiddleware(authService)
app.use('*', createRequestIdMiddleware())
app.use('*', createClientIpMiddleware({ trustedProxies: serverConfig.trustedProxies }))
app.use('/api/v1/*', authMiddleware)
app.use('/api/v1/*', createCsrfMiddleware(authService))
app.use('/api/v1/*', createRateLimitMiddleware(rateLimiter))
// Central limit for session writes (log-only unless SLATEBASE_WRITE_RATE_LIMIT_MODE=enforce).
const writeRateLimit = createSessionWriteRateLimit({
  mode: resolveWriteRateLimitMode(process.env['SLATEBASE_WRITE_RATE_LIMIT_MODE'], logger),
  logger,
})
app.use('/api/v1/*', writeRateLimit.middleware)
app.use('/api/v1/*', createMustChangePasswordMiddleware(userRepository))

// Global error handler — catches unhandled exceptions and returns proper JSON
app.onError((err, c) => {
  const requestId = c.res.headers.get('X-Request-Id') ?? undefined
  logger.error('Unhandled error', {
    message: err.message,
    stack: err.stack,
    path: c.req.path,
    method: c.req.method,
    requestId,
  })
  return c.json({ code: 'INTERNAL_ERROR', message: 'Internal server error', timestamp: new Date().toISOString() }, 500)
})

// Default-deny vault authorization — must be registered before every vault-related route
// mount below (Hono only runs middleware registered ahead of the routes it guards).
app.use('/api/v1/vaults/:vaultId/*', createVaultAuthorizationMiddleware({ vaultRegistry, accessControl: vaultAccessControl }))

// Feature guards for route protection
app.use('/api/v1/chat/*', createFeatureGuard('chat', featureToggleService))
app.use('/api/v1/chat/conversations/:conversationId/call/*', createFeatureGuard('chat-video', featureToggleService))
app.use('/api/v1/theme-store/*', createFeatureGuard('obsidian-theme-store', featureToggleService))
app.use('/api/v1/theme-store', createFeatureGuard('obsidian-theme-store', featureToggleService))
app.use('/api/v1/vaults/:vaultId/theme-store/*', createFeatureGuard('obsidian-theme-store', featureToggleService))
app.use('/api/v1/vaults/:vaultId/theme-store', createFeatureGuard('obsidian-theme-store', featureToggleService))
app.use('/api/v1/vaults/:vaultId/plugins/*', createFeatureGuard('obsidian-plugin-compat', featureToggleService))
app.use('/api/v1/vaults/:vaultId/plugins', createFeatureGuard('obsidian-plugin-compat', featureToggleService))
app.use('/api/v1/plugin-store/*', createFeatureGuard('obsidian-plugin-compat', featureToggleService))
app.use('/api/v1/plugin-store', createFeatureGuard('obsidian-plugin-compat', featureToggleService))
app.use('/api/v1/mcp/tokens', createFeatureGuard('mcp', featureToggleService))
app.use('/api/v1/mcp/tokens/*', createFeatureGuard('mcp', featureToggleService))
app.use('/api/v1/vaults/:vaultId/git-sync', createFeatureGuard('git-sync', featureToggleService))
app.use('/api/v1/vaults/:vaultId/git-sync/*', createFeatureGuard('git-sync', featureToggleService))
app.use('/api/v1/timeline/*', createFeatureGuard('timeline', featureToggleService))
app.use('/api/v1/timeline', createFeatureGuard('timeline', featureToggleService))
app.use('/api/v1/owntracks/*', createFeatureGuard('owntracks', featureToggleService))
app.use('/api/v1/whatsapp/*', createFeatureGuard('whatsapp', featureToggleService))
app.use('/api/v1/mail-import', createFeatureGuard('mail-import', featureToggleService))
app.use('/api/v1/mail-import/*', createFeatureGuard('mail-import', featureToggleService))
app.use('/api/v1/mail-oauth/*', createFeatureGuard('mail-import', featureToggleService))
app.use('/api/v1/calendar/*', createFeatureGuard('calendar', featureToggleService))
app.use('/api/v1/calendar-oauth/*', createFeatureGuard('calendar', featureToggleService))
app.use('/api/v1/vaults/:vaultId/transcribe', createFeatureGuard('voice-transcription', featureToggleService))
app.use('/api/v1/vaults/:vaultId/bases/*', createFeatureGuard('bases', featureToggleService))
app.use('/api/v1/vaults/:vaultId/public-shares', createFeatureGuard('public-shares', featureToggleService))
app.use('/api/v1/vaults/:vaultId/public-shares/*', createFeatureGuard('public-shares', featureToggleService))
app.use('/api/v1/public-shares', createFeatureGuard('public-shares', featureToggleService))
app.use('/api/v1/public-shares/*', createFeatureGuard('public-shares', featureToggleService))
// The anonymous reader gets a plain 404 while the feature is off: it must not reveal that links exist.
app.use('/api/v1/public/s/*', async (c, next) => {
  if (featureToggleService.isEnabled('public-shares')) return next()
  return c.json({ code: 'NOT_FOUND', message: 'Not found', timestamp: new Date().toISOString() }, 404)
})
app.use('/api/v1/vaults/:vaultId/activity', createFeatureGuard('activity-timeline', featureToggleService))
app.use('/api/v1/auth/passkey/*', createFeatureGuard('passkeys', featureToggleService))
app.use('/api/v1/users/me/passkeys/*', createFeatureGuard('passkeys', featureToggleService))
app.use('/api/v1/admin/users/:userId/passkeys', createFeatureGuard('passkeys', featureToggleService))
app.use('/api/v1/auth/password-reset/*', createFeatureGuard('mail-recovery', featureToggleService))
app.use('/api/v1/auth/email/*', createFeatureGuard('mail-recovery', featureToggleService))
app.use('/api/v1/users/me/email', createFeatureGuard('mail-recovery', featureToggleService))

// Route registration
app.route('/api/v1', router)
app.route('/api/v1', createAccountRoutes({
  recovery: accountRecoveryService,
  passkeys: passkeyService,
  logger,
  isPasskeyAvailable: async (originHeader) => (await resolvePasskeyRelyingParty(originHeader)) !== null,
}))
app.route('/api/v1', createPasskeyRoutes({
  passkeys: passkeyService,
  logger,
  cookieConfig: { trustedProxies: serverConfig.trustedProxies, cookieSecureMode: serverConfig.cookieSecure, sessionMaxLifetimeDays: serverConfig.sessionMaxLifetimeDays },
  resolveRelyingParty: resolvePasskeyRelyingParty,
}))
app.route('/api/v1', createAccountSettingsRoutes({
  settings: accountSettingsStore,
  mailService,
  getAllowedOrigins,
  logger,
  auditService,
  // Grants were issued for the old issuer/resource: end them all when it changes.
  onOAuthIssuerChanged: async () => (oauthService === undefined ? 0 : oauthService.revokeAll()),
}))

// Feature toggle routes (admin + public)
const adminFeatureApp = createAdminFeatureRoutes({
  featureToggleService,
  auditService,
  // Switching MCP OAuth off ends every grant it handed out (they stay gone when switched back on).
  onToggled: async (featureName, enabled, userId) => {
    if (featureName !== 'mcp-oauth' || enabled || oauthService === undefined) return
    try {
      const revoked = await oauthService.revokeAll()
      await auditService.log({
        userId,
        action: 'CONFIG_CHANGED',
        target: 'mcp-oauth',
        ipAddress: '0.0.0.0',
        success: true,
        details: JSON.stringify({ operation: 'oauth_switched_off', revokedGrants: revoked }),
      })
    } catch (err) {
      // The route swallows hook errors; log here. Access tokens are refused anyway while the
      // feature is off (see `validateOAuthToken`), so a failed revoke does not leave access open.
      logger.error('Revoking MCP OAuth grants after switching the feature off failed', { error: String(err) })
    }
  },
})
app.route('/api/v1/admin', adminFeatureApp)

const publicFeatureApp = createPublicFeatureRoutes({ featureToggleService })
app.route('/api/v1', publicFeatureApp)

// MCP route registration (after main routes, before server start)
// Token routes use session auth (registered under /api/v1/mcp/tokens — session middleware applies)
// MCP transport routes are handled OUTSIDE Hono to avoid double-response issues
// .well-known/mcp.json is public (no auth)
if (featureToggleService.isEnabled('mcp') && mcpTokenService !== undefined && mcpTokenRoutes !== undefined) {
  app.route('/api/v1/mcp/tokens', mcpTokenRoutes)
}
app.get('/.well-known/mcp.json', createMcpWellKnownHandler(featureToggleService))
if (oauthService !== undefined) {
  // OAuth for the MCP endpoint: public metadata at the root, API under /api/v1/oauth/*
  // (register/token/revoke bypass session auth, see `isPublicAuthPath`).
  app.route('/api/v1', createOAuthRoutes({
    service: oauthService,
    logger,
    isAvailable: async () => (await getOAuthUrls()) !== null,
    getAllowedOrigins,
  }))
  app.route('', createOAuthMetadataRoutes({ getUrls: getOAuthUrls }))
}
app.route('', versionRoutes)
app.route('', createHealthRoutes({ isReady }))

// Plugin route registration (auth middleware applies via /api/v1/* pattern)
const pluginService = new PluginService(pluginStore, pluginInstaller, eventBus, (vaultId) => vaultAccessControl.getUsersWithAccess(vaultId))
const pluginRoutes = createPluginRoutes({
  pluginService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
})
app.route('/api/v1/vaults/:vaultId/plugins', pluginRoutes)
app.route('/api/v1/vaults/:vaultId/keychain', createKeychainRoutes({ keychainService, logger }))
// One reporter for every .obsidian/ file, so a deviation is logged once per process.
const appConfigDeviationReporter = new DeviationReporter(logger)
const appConfigService = new AppConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/app-config', createAppConfigRoutes({ appConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const appearanceConfigService = new AppearanceConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/appearance-config', createAppearanceConfigRoutes({ appearanceConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const graphConfigService = new GraphConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/graph-config', createGraphConfigRoutes({ graphConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const bookmarksConfigService = new BookmarksConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/bookmarks-config', createBookmarksConfigRoutes({ bookmarksConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const hotkeysConfigService = new HotkeysConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/hotkeys-config', createHotkeysConfigRoutes({ hotkeysConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const pagePreviewConfigService = new PagePreviewConfigService()
app.route('/api/v1/vaults/:vaultId/page-preview-config', createPagePreviewConfigRoutes({ pagePreviewConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const commandPaletteConfigService = new CommandPaletteConfigService()
app.route('/api/v1/vaults/:vaultId/command-palette-config', createCommandPaletteConfigRoutes({ commandPaletteConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const explorerSortConfigService = new ExplorerSortConfigService()
app.route('/api/v1/vaults/:vaultId/explorer-sort-config', createExplorerSortConfigRoutes({ explorerSortConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))
const workspacesConfigService = new WorkspacesConfigService(appConfigDeviationReporter)
app.route('/api/v1/vaults/:vaultId/workspaces-config', createWorkspacesConfigRoutes({ workspacesConfigService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }))

// Snippet route registration (auth middleware applies via /api/v1/* pattern)
const snippetRoutes = createSnippetRoutes({
  snippetStore,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
})
app.route('/api/v1/vaults/:vaultId/snippets', snippetRoutes)

// Obsidian theme routes (themes live in the vault's .obsidian/themes/; access levels come from
// the vault-authorization middleware: GET = read, everything else = write)
const themeService = new ThemeService()
const themeRoutes = createThemeRoutes({
  themeService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
})
app.route('/api/v1/vaults/:vaultId/themes', themeRoutes)

// Slatebase's own releases (update hint, release notes): looked up here so the browser never calls GitHub itself.
app.route('/api/v1/releases', createReleaseRoutes({ releaseInfoService: new ReleaseInfoService(logger), logger }))

// Community theme store (browse/install/update Obsidian community themes from GitHub; feature-guarded above).
// Fetches only from raw.githubusercontent.com and never sends credentials.
const themeStoreCache = new ThemeStoreCache(
  { cacheTtlCatalog: 60 * 60 * 1000, cacheTtlManifest: 15 * 60 * 1000 },
  serverConfig.dataDir,
  logger,
)
await themeStoreCache.load()
const themeStoreClient = new ThemeStoreClient(logger)
const themeStoreService = new ThemeStoreService(themeStoreClient, themeStoreCache, themeService, logger)
app.route('/api/v1/theme-store', createThemeStoreRoutes({ themeStoreService, logger }))
app.route(
  '/api/v1/vaults/:vaultId/theme-store',
  createVaultThemeStoreRoutes({ themeStoreService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger }),
)
// Warm the catalog in the background so the first visit is instant. Not awaited: an offline server must start
// normally (the helper logs one warning and keeps the persisted catalog).
if (featureToggleService.isEnabled('obsidian-theme-store')) {
  void warmThemeStoreCatalog(themeStoreService, logger)
}

// Plugin Store route registration (auth middleware applies via /api/v1/* pattern)
const pluginStoreRoutes = createPluginStoreRoutes({ pluginStoreService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger })
const vaultPluginStoreRoutes = createVaultPluginStoreRoutes({ pluginStoreService, accessControl: vaultAccessControl, vaultRegistry, eventBus, logger })
app.route('/api/v1/plugin-store', pluginStoreRoutes)
app.route('/api/v1/vaults/:vaultId/plugins', vaultPluginStoreRoutes)

// Search route registration (auth middleware applies via /api/v1/* pattern)
const searchRoutes = createSearchRoutes({ searchService, replaceService, vaultAccessControl, logger, publisher: { eventBus, accessControl: vaultAccessControl, logger }, activityService: activityEnabled ? activityStore : undefined })
app.route('/api/v1', searchRoutes)
// Closure, not a direct reference: `linkIndexHook` is a `const` declared further down; the arrow only runs on a request.
const tagRenameService = new TagRenameService({
  vaultService,
  getLinkIndex,
  onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
  logger,
})
app.route('/api/v1', createTagRoutes({ tagRenameService, publisher: { eventBus, accessControl: vaultAccessControl, logger }, accessControl: vaultAccessControl, logger }))

// Upload route registration (auth middleware applies via /api/v1/* pattern)
const uploadRoutes = createUploadRoutes({
  accessControl: vaultAccessControl,
  vaultRegistry,
  uploadConfig: config.getUploadConfig(),
  eventBus,
  logger,
  linkIndexHook: { onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) } },
  activityService: activityEnabled ? activityStore : undefined,
})
app.route('/api/v1', uploadRoutes)

// Template route registration (auth middleware applies via /api/v1/* pattern)
const templatesConfig = config.getTemplatesConfig()
const noteConfigService = new NoteConfigService()
const vaultConfigStore = new VaultConfigStore(
  (vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath ?? null,
  templatesConfig.directory,
  logger,
  noteConfigService,
)
const templateService = new TemplateService(templatesConfig.directory, vaultManager, logger, vaultConfigStore)
const templateRoutes = createTemplateRoutes({
  templateService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
  // Closure, not a direct reference: `linkIndexHook` is a `const` declared further down.
  linkIndexHook: { onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) } },
  activityService: activityEnabled ? activityStore : undefined,
})
app.route('/api/v1', templateRoutes)

// Statistics route registration (auth middleware applies via /api/v1/* pattern)
const statisticsService = new VaultStatisticsService(
  (vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath,
  logger,
)
const statisticsRoutes = createStatisticsRoutes({
  accessControl: vaultAccessControl,
  vaultRegistry,
  statisticsService,
  logger,
})
app.route('/api/v1', statisticsRoutes)

// File version route registration (auth middleware applies via /api/v1/* pattern)
const fileVersionRoutes = createFileVersionRoutes({
  versionService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
  linkIndexHook: { onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) } },
  activityService: activityEnabled ? activityStore : undefined,
})
app.route('/api/v1', fileVersionRoutes)

// Trash routes registration (auth middleware applies via /api/v1/* pattern)
const trashRoutes = createTrashRoutes({
  trashService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  eventBus,
  logger,
  // Closure, not a direct reference: `linkIndexHook` is a `const` declared
  // further down — the arrow body only runs on an actual restore, long after
  // the module finished initializing.
  linkIndexHook: {
    onFileRestored: (vaultId, filePath) => { linkIndexHook.onFileRestored(vaultId, filePath) },
  },
  // Record a note.restored timeline event (no-op unless the feature is on).
  activityService: activityEnabled ? activityStore : undefined,
})
app.route('/api/v1', trashRoutes)

// Git-Sync route registration (auth middleware applies via /api/v1/* pattern; feature-gated below)
const gitSyncConfigStore = new GitSyncConfigStore(serverConfig.dataDir)
const gitSyncStatusStore = new GitSyncStatusStore(serverConfig.dataDir)
const gitCli = new GitCli()
// Record one sync.completed per effective pull; gated on the activity-timeline
// feature. Fire-and-forget — never part of the sync's success (Task 2.4, L8).
const gitSyncRecordActivity = activityEnabled
  ? (vaultId: string, event: { remoteName: string; pulledFiles: number; pushedFiles: number }): void => {
      void activityStore.record(vaultId, {
        type: 'sync.completed',
        path: '/',
        user: 'Git-Sync',
        origin: 'git-sync',
        pulledFiles: event.pulledFiles,
        pushedFiles: event.pushedFiles,
        remoteName: event.remoteName,
      })
    }
  : undefined
// Trash, versions, per-file activity and link index for what a pull changes on disk.
// Closures for linkIndexHook: it is a `const` declared further down, only read at sync time.
const gitSyncSideEffects = new SyncSideEffects({
  gitCli,
  trashService,
  versionService,
  logger,
  ...(activityEnabled
    ? {
        recordActivity: (vaultId: string, event: ActivityEventInput): void => {
          void activityStore.record(vaultId, event).catch((error: unknown) => {
            // Recording is a side effect and must not fail the write, but a lost event is worth a log line.
            logger.warn('Could not record an activity event', { vaultId, type: event.type, error: error instanceof Error ? error.message : String(error) })
          })
        },
      }
    : {}),
  linkIndexHook: {
    onFileSaved: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
    onFileDeleted: (vaultId, filePath) => linkIndexHook.onFileDeleted(vaultId, filePath),
    onFileRenamed: (vaultId, oldPath, newPath) => linkIndexHook.onFileRenamed(vaultId, oldPath, newPath),
  },
})
const gitSyncEngine = new GitSyncEngine(gitCli, vaultRegistry, gitSyncConfigStore, gitSyncStatusStore, moduleSecretStore, serverConfig.dataDir, logger, eventBus, vaultAccessControl, gitSyncRecordActivity, gitSyncSideEffects)
const gitSyncScheduler = new GitSyncScheduler(gitSyncConfigStore, gitSyncStatusStore, gitSyncEngine, logger)
const gitSshKeyGenerator = new SshKeyGenerator()
const gitSyncRoutes = createGitSyncRoutes({
  configStore: gitSyncConfigStore,
  statusStore: gitSyncStatusStore,
  secretStore: moduleSecretStore,
  syncEngine: gitSyncEngine,
  sshKeyGenerator: gitSshKeyGenerator,
  accessControl: vaultAccessControl,
  vaultRegistry,
  logger,
})
app.route('/api/v1', gitSyncRoutes)

// Mail-Import route registration (auth middleware applies via /api/v1/* pattern; feature-gated below)
const mailImportConfigStore = new MailImportConfigStore(serverConfig.dataDir, logger)
const mailImportStatusStore = new MailImportStatusStore(serverConfig.dataDir)
const imapClient = new ImapClient()
const mailNoteWriter = new MailNoteWriter(
  vaultManager,
  logger,
  eventBus,
  vaultAccessControl,
  // Record an imported mail as note.created with origin='mail-import'.
  // Fire-and-forget; no-op unless activity-timeline is enabled (Task 3.3, L8).
  activityEnabled
    ? (vaultId: string, notePath: string): void => {
        void activityStore.record(vaultId, {
          type: 'note.created',
          path: notePath,
          user: 'Mail-Import',
          origin: 'mail-import',
        })
      }
    : undefined,
  // Keep the link index in step with this second write path — not feature-gated
  // (correctness fix independent of the timeline, L1). Closure: linkIndexHook is
  // a const declared further down; the body runs only on an actual import.
  (vaultId: string, notePath: string, content: string): void => {
    linkIndexHook.onFileSaved(vaultId, notePath, content)
  },
)
const mailImportedStore = new ImportedMessageStore(serverConfig.dataDir)
const mailOAuthProviders = new MailOAuthProviderStore(serverConfig.dataDir, moduleSecretStore)
const mailOAuthService = new MailOAuthService({
  providers: mailOAuthProviders,
  states: new MailOAuthStateStore(),
  configStore: mailImportConfigStore,
  secretStore: moduleSecretStore,
  // Same rule as mailed links: the configured (or first HTTPS) allowed origin, never a request header.
  getRedirectBase: async () => resolveMailBaseUrl((await accountSettingsStore.get()).mailBaseUrl, getAllowedOrigins()),
  logger,
})
const mailCredentialResolver = new MailCredentialResolver(moduleSecretStore, mailOAuthService)
const mailImportEngine = new MailImportEngine(
  mailImportConfigStore, mailImportStatusStore, mailCredentialResolver, imapClient, mailNoteWriter, logger, mailImportedStore,
  // An account only writes into a vault that still belongs to its owner.
  (ownerId, vaultId) => vaultRegistry.findById(vaultId)?.ownerId === ownerId,
)
const mailImportOwnerData = new MailImportOwnerData(mailImportConfigStore, mailImportStatusStore, mailImportedStore, mailOAuthProviders, moduleSecretStore, logger)
const mailImportScheduler = new MailImportScheduler(
  mailImportConfigStore, mailImportStatusStore, mailImportEngine, logger, undefined,
  () => featureToggleService.isEnabled('mail-import'),
)
const mailImportRoutes = createMailImportRoutes({
  configStore: mailImportConfigStore,
  statusStore: mailImportStatusStore,
  secretStore: moduleSecretStore,
  importEngine: mailImportEngine,
  imapClient,
  credentialResolver: mailCredentialResolver,
  importedStore: mailImportedStore,
  onAccountRemoved: (ownerId, configId) => mailOAuthService.forget(ownerId, configId),
  vaultRegistry,
  logger,
})
app.route('/api/v1', mailImportRoutes)
app.route('/api/v1', createMailOAuthRoutes({ service: mailOAuthService, providers: mailOAuthProviders, vaultRegistry, logger }))

// Calendar (read-only, Google Calendar via OAuth); feature-gated above
const calendarAccountStore = new CalendarAccountStore(serverConfig.dataDir, logger)
const calendarOAuthProviders = new CalendarOAuthProviderStore(serverConfig.dataDir, moduleSecretStore)
const calendarOAuthService = new CalendarOAuthService({
  providers: calendarOAuthProviders,
  states: new CalendarOAuthStateStore(),
  accounts: calendarAccountStore,
  secretStore: moduleSecretStore,
  // Same rule as mail: the configured (or first HTTPS) allowed origin, never a request header.
  getRedirectBase: async () => resolveMailBaseUrl((await accountSettingsStore.get()).mailBaseUrl, getAllowedOrigins()),
  logger,
})
const calendarService = new CalendarService({
  accounts: calendarAccountStore,
  providers: { google: new GoogleCalendarProvider() },
  tokens: calendarOAuthService,
  cache: new CalendarCache(),
  onAccountRemoved: (ownerId, accountId) => calendarOAuthService.forget(ownerId, accountId),
})
app.route('/api/v1', createCalendarRoutes({ service: calendarService, oauth: calendarOAuthService, providers: calendarOAuthProviders, logger }))
const calendarOwnerData = new CalendarOwnerData(calendarAccountStore, calendarOAuthProviders, moduleSecretStore)

// Voice-Transcription route registration (auth middleware applies via /api/v1/* pattern; feature-gated above).
// The Whisper backend URL is env-only (SLATEBASE_TRANSCRIPTION_BACKEND_URL); without it the
// service reports isConfigured()=false and the route answers 503 — the feature toggle alone
// does not make it work. Own per-user rate limit (10/min): a session-only, resource-heavy endpoint.
const transcriptionConfig = loadTranscriptionConfig(config)
const transcriptionService = new TranscriptionService(
  transcriptionConfig,
  (backendUrl) => new WhisperClient({ backendUrl, timeoutMs: transcriptionConfig.timeoutMs }, logger),
)
const transcriptionRateLimiter = new SlidingWindowRateLimiter(10, 60_000)
const transcriptionRoutes = createTranscriptionRoutes({
  transcriptionService,
  accessControl: vaultAccessControl,
  vaultRegistry,
  rateLimiter: transcriptionRateLimiter,
  logger,
})
app.route('/api/v1', transcriptionRoutes)
if (featureToggleService.isEnabled('voice-transcription') && !transcriptionService.isConfigured()) {
  logger.warn(
    'Feature "voice-transcription" is enabled but no Whisper backend is configured — ' +
    'set SLATEBASE_TRANSCRIPTION_BACKEND_URL. Dictation requests will return 503 until then.',
  )
}

// Preferences route registration (auth middleware applies via /api/v1/* pattern)
const preferencesStore = new PreferencesStore(serverConfig.dataDir, logger)
const preferencesRoutes = createPreferencesRoutes({ preferencesService: preferencesStore, logger, eventBus })
app.route('/api/v1', preferencesRoutes)

// Vault config route registration (auth middleware applies via /api/v1/* pattern)
const vaultConfigRoutes = createVaultConfigRoutes({
  vaultConfigService: vaultConfigStore,
  accessControl: vaultAccessControl,
  logger,
})
app.route('/api/v1', vaultConfigRoutes)

// Property-type route registration (auth middleware applies via /api/v1/* pattern)
const propertyTypeStore = new PropertyTypeStore(
  (vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath ?? null,
  logger,
  appConfigDeviationReporter,
)
const propertyTypeRoutes = createPropertyTypeRoutes({
  propertyTypeService: propertyTypeStore,
  accessControl: vaultAccessControl,
  vaultRegistry,
  logger,
})
app.route('/api/v1', propertyTypeRoutes)

// Spellcheck dictionary route registration (auth middleware applies via /api/v1/* pattern)
const spellcheckDictionaryStore = new SpellcheckDictionaryStore(
  (vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath ?? null,
  logger,
)
app.route('/api/v1', createSpellcheckDictionaryRoutes({
  spellcheckDictionaryService: spellcheckDictionaryStore,
  logger,
}))

// Timeline: Google Maps export → one markdown file per day (feature-gated on `timeline`).
// Closures for the hooks: `linkIndexHook` is a `const` declared further down, only read at import time.
const timelineConfigStore = new TimelineConfigStore(serverConfig.dataDir, logger)
// The timeline belongs to a user and writes only into a vault that user owns.
const timelineOwnsVault = (ownerId: string, vaultId: string): boolean => vaultRegistry.findById(vaultId)?.ownerId === ownerId
const timelineOwnerData = new TimelineOwnerData(timelineConfigStore, moduleSecretStore, logger)
const timelineVault = createTimelineVaultAccess({
  vaultService,
  getVaultRoot: (vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath ?? null,
  logger,
})
const timelinePlaceCache = new PlaceCache((vaultId: string) => vaultRegistry.findById(vaultId)?.storagePath ?? null, logger)
const timelineService = new TimelineService(
  timelineConfigStore,
  timelineVault,
  {
    fileWritten: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
    imported: (vaultId, result, folder, actor) => {
      if (activityEnabled) {
        void activityStore.record(vaultId, {
          type: 'sync.completed',
          path: '/',
          user: actor.username,
          origin: 'timeline',
          pulledFiles: result.daysCreated + result.daysUpdated,
          pushedFiles: 0,
          remoteName: 'Timeline-Import',
        }).catch((error: unknown) => {
          logger.warn('Could not record the timeline import in the activity log', { vaultId, error: error instanceof Error ? error.message : String(error) })
        })
      }
      void vaultAccessControl.getUsersWithAccess(vaultId).then((userIds) => {
        eventBus.publish({
          type: 'vault:change',
          payload: { vaultId, action: 'saved', path: `${folder}/`, userId: actor.userId, username: actor.username },
          target: { kind: 'users', userIds },
          excludeUserId: actor.userId,
        })
      }).catch((error: unknown) => {
        logger.warn('Failed to publish timeline vault change', { vaultId, error: String(error) })
      })
    },
    // Names were written by a background run: no client knows about it, so nobody is left out.
    namesApplied: (vaultId, folder) => {
      void vaultAccessControl.getUsersWithAccess(vaultId).then((userIds) => {
        eventBus.publish({
          type: 'vault:change',
          payload: { vaultId, action: 'saved', path: `${folder}/`, userId: 'timeline', username: 'Timeline' },
          target: { kind: 'users', userIds },
        })
      }).catch((error: unknown) => {
        logger.warn('Failed to publish timeline vault change', { vaultId, error: String(error) })
      })
    },
  },
  {
    cache: timelinePlaceCache,
    secrets: createTimelineSecrets(moduleSecretStore),
    createGeocoder: (kind, apiKey) => createGeocoder(kind, apiKey, `Slatebase/${getVersion()}`),
    onError: (ownerId, error) => { logger.error('Timeline place naming failed', { ownerId, error: String(error) }) },
  },
  timelineOwnsVault,
)
const timelineEditor = new TimelineEditor({
  target: (ownerId) => timelineService.target(ownerId),
  vault: timelineVault,
  withLock: (vaultId, fn) => timelineService.withLock(vaultId, fn),
  rebuildOverview: (vaultId, folder) => timelineService.rebuildOverview(vaultId, folder),
  getGeocoder: (ownerId) => timelineService.getGeocoder(ownerId),
  hooks: {
    fileWritten: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
    // The editing tab has the answer already; every other client of the vault hears about the file.
    dayEdited: (vaultId, filePath, actor) => {
      void vaultAccessControl.getUsersWithAccess(vaultId).then((userIds) => {
        eventBus.publish({
          type: 'vault:change',
          payload: { vaultId, action: 'saved', path: filePath, userId: actor.userId, username: actor.username },
          target: { kind: 'users', userIds },
          excludeUserId: actor.userId,
        })
      }).catch((error: unknown) => {
        logger.warn('Failed to publish timeline vault change', { vaultId, error: String(error) })
      })
    },
  },
})
app.route('/api/v1', createTimelineRoutes({ service: timelineService, editor: timelineEditor, logger }))

// OwnTracks: the phone posts locations, the module writes places per day (feature-gated on `owntracks`).
// Separate from the Timeline module on purpose: own store, own files, own token.
const ownTracksRoot = (vaultId: string): string | null => vaultRegistry.findById(vaultId)?.storagePath ?? null
const ownTracksVault = createOwnTracksVaultAccess({ vaultService, getVaultRoot: ownTracksRoot, logger })
const ownTracksOwnerOfVault = (vaultId: string): string | null => vaultRegistry.findById(vaultId)?.ownerId ?? null
const ownTracksConfigStore = new OwnTracksConfigStore(serverConfig.dataDir, ownTracksOwnerOfVault, logger)
const ownTracksOwnerData = new OwnTracksOwnerData(ownTracksConfigStore, moduleSecretStore, logger)
const ownTracksService = new OwnTracksService({
  config: ownTracksConfigStore,
  ownerOfVault: ownTracksOwnerOfVault,
  ownsVault: (ownerId, vaultId) => ownTracksOwnerOfVault(vaultId) === ownerId,
  points: new OwnTracksPointStore(ownTracksRoot, logger),
  places: new OwnTracksPlaceStore(ownTracksRoot, logger),
  secrets: createOwnTracksSecrets(moduleSecretStore),
  isActive: () => featureToggleService.isEnabled('owntracks'),
  // Only where the Leaflet plugin is installed: the pins live in its own settings.
  numberedPins: async (vaultId) => {
    if ((await pluginService.getManifest(vaultId, LEAFLET_PLUGIN_ID)) === null) return
    const next = withNumberedPins(await pluginService.loadSettings(vaultId, LEAFLET_PLUGIN_ID))
    if (next !== null) await pluginService.saveSettings(vaultId, LEAFLET_PLUGIN_ID, next)
  },
  vault: ownTracksVault,
  // The place-name service is the one the user chose in their timeline settings.
  placeNames: {
    getGeocoder: async (vaultId) => {
      const ownerId = vaultRegistry.findById(vaultId)?.ownerId
      return ownerId ? timelineService.getChosenGeocoder(ownerId) : null
    },
    cache: timelinePlaceCache,
  },
  dailyNotePath: createDailyNotePathResolver({ noteConfig: noteConfigService, getVaultRoot: ownTracksRoot, defaultFormat: DEFAULT_DAILY_NOTE_FORMAT }),
  hooks: {
    fileWritten: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
    changed: (vaultId, filePaths) => {
      if (activityEnabled) {
        // Day files and daily-note blocks are edits; the store folds rapid ones into one event per file.
        for (const filePath of markdownPathsOf(filePaths)) {
          void activityStore.record(vaultId, { type: 'note.edited', path: filePath, user: 'OwnTracks', origin: 'owntracks' }).catch((error: unknown) => {
            logger.warn('Could not record the OwnTracks write in the activity log', { vaultId, error: error instanceof Error ? error.message : String(error) })
          })
        }
      }
      void vaultAccessControl.getUsersWithAccess(vaultId).then((userIds) => {
        for (const filePath of filePaths) {
          eventBus.publish({
            type: 'vault:change',
            payload: { vaultId, action: 'saved', path: filePath, userId: 'owntracks', username: 'OwnTracks' },
            target: { kind: 'users', userIds },
          })
        }
      }).catch((error: unknown) => {
        logger.warn('Failed to publish OwnTracks vault change', { vaultId, error: String(error) })
      })
    },
  },
  onWarn: (vaultId, message) => { logger.warn(message, { vaultId }) },
  onError: (vaultId, error) => { logger.error('OwnTracks day write failed', { vaultId, error: String(error) }) },
})
app.route('/api/v1', createOwnTracksRoutes({ service: ownTracksService, logger }))

// WhatsApp (unofficial link through Baileys): one link per user, notes only into the user's own vault.
// Feature-gated on `whatsapp` (cold, default on).
const WHATSAPP_MAX_MEDIA_BYTES = WHATSAPP_LIMITS.maxMediaBytes
const whatsAppConfigStore = new WhatsAppConfigStore(serverConfig.dataDir, logger)
const whatsAppService = new WhatsAppService({
  config: whatsAppConfigStore,
  ownsVault: (ownerId, vaultId) => vaultRegistry.findById(vaultId)?.ownerId === ownerId,
  vault: {
    ...createTimelineVaultAccess({ vaultService, getVaultRoot: ownTracksRoot, logger }),
    // A medium keeps its name: an existing file is the same medium, not a conflict.
    writeBinaryIfAbsent: async (vaultId, filePath, data) => {
      try {
        await vaultService.saveFile(vaultId, filePath, data, undefined, WHATSAPP_MAX_MEDIA_BYTES, true)
        return true
      } catch (error) {
        if (error instanceof FileConflictError) return false
        throw error
      }
    },
  },
  keyManager: moduleSecretKeyManager,
  dataDir: serverConfig.dataDir,
  logger,
  publish: (userId, update) => {
    eventBus.publish({ type: 'whatsapp:update', payload: { ...update }, target: { kind: 'users', userIds: [userId] } })
  },
  hooks: {
    fileWritten: (vaultId, filePath, content) => { linkIndexHook.onFileSaved(vaultId, filePath, content) },
    changed: (vaultId, filePaths) => {
      if (activityEnabled) {
        // Only notes are activity; the copied media shows up through the vault change below.
        for (const filePath of filePaths.filter((p) => p.endsWith('.md'))) {
          void activityStore.record(vaultId, { type: 'note.edited', path: filePath, user: 'WhatsApp', origin: 'whatsapp' }).catch((error: unknown) => {
            logger.warn('Could not record the WhatsApp import in the activity log', { vaultId, error: error instanceof Error ? error.message : String(error) })
          })
        }
      }
      void vaultAccessControl.getUsersWithAccess(vaultId).then((userIds) => {
        for (const filePath of filePaths) {
          eventBus.publish({
            type: 'vault:change',
            payload: { vaultId, action: 'saved', path: filePath, userId: 'whatsapp', username: 'WhatsApp' },
            target: { kind: 'users', userIds },
          })
        }
      }).catch((error: unknown) => {
        logger.warn('Failed to publish WhatsApp vault change', { vaultId, error: String(error) })
      })
    },
  },
})
const whatsAppOwnerData = new WhatsAppOwnerData(whatsAppConfigStore, (userId) => whatsAppService.removeUser(userId), logger)
app.route('/api/v1', createWhatsAppRoutes({ service: whatsAppService, logger }))

// Property metadata route registration (auth middleware applies via /api/v1/* pattern)
const propertyRoutes = createPropertyRoutes({
  linkIndexResolver: (vaultId: string) => linkIndexCache.getAsync(vaultId),
  propertyTypeService: propertyTypeStore,
  accessControl: vaultAccessControl,
  logger,
})
app.route('/api/v1', propertyRoutes)

// Bases query routes (feature-gated on `bases`; vault auth via shared middleware)
const basesRoutes = createBasesRoutes({
  linkIndexResolver: (vaultId: string) => linkIndexCache.getAsync(vaultId),
  propertyTypeService: propertyTypeStore,
  logger,
})
app.route('/api/v1', basesRoutes)

// Public share links (feature-gated on `public-shares`). Management needs a session; the reader
// routes are anonymous and bypass session auth via isPublicSharePath (auth/middleware.ts).
app.route('/api/v1', createPublicShareManagementRoutes({ service: publicShareService, auditService, logger }))
app.route(
  '/api/v1/public/s',
  createPublicShareReaderRoutes({
    service: publicShareService,
    auditService,
    logger,
    cookieConfig: { trustedProxies: serverConfig.trustedProxies, cookieSecureMode: serverConfig.cookieSecure },
  }),
)

// Error reporting intake (feature-gated on `error-reporting`, default off)
const errorReportRoutes = createErrorReportRoutes({ service: errorReportStore, logger })
app.use('/api/v1/error-reports', createFeatureGuard('error-reporting', featureToggleService))
app.route('/api/v1', errorReportRoutes)

// Activity timeline read route (feature-gated on `activity-timeline`; vault auth via shared middleware)
const activityRoutes = createActivityRoutes({
  activityService: activityStore,
  logger,
})
app.route('/api/v1', activityRoutes)

// Welcome vault route registration (auth + CSRF middleware applies via /api/v1/* pattern)
const welcomeVaultRoutes = createWelcomeVaultRoutes({
  welcomeVaultService,
  userService,
  vaultService,
  configService: config,
  linkIndexCache,
  logger,
})
app.route('/api/v1', welcomeVaultRoutes)

// Proxy route — CORS-free HTTP forwarding for Obsidian plugin compat (requestUrl).
// The allowlist comes from the layered config (default.json < server-config.json < env),
// read per request so an admin's change via PUT /admin/config applies without a restart.
// Default-deny: an empty allowlist disables the route entirely, see PROXY_NOT_CONFIGURED
// in proxyRoutes.ts — there is no "allow everything public" fallback. The env var
// SLATEBASE_PROXY_ALLOWED_ORIGINS still wins and pins the list beyond the admin UI.
import { createProxyRoutes } from './api/proxyRoutes.js'
// A single map view fires dozens of tile/glyph/style requests at once, so 60/min was
// exhausted by one map load (429s, half-empty map). 600/min is ~10 req/s per user.
const proxyRateLimiter = new SlidingWindowRateLimiter(600, 60_000)
const proxyRoutes = createProxyRoutes({
  logger,
  getAllowedOrigins: () => config.getProxyConfig().allowedOrigins,
  rateLimiter: proxyRateLimiter,
})
app.route('/api/v1', proxyRoutes)

// CleanupJob — periodic trash purge and version pruning
const cleanupJob = new CleanupJob(
  trashService,
  versionService,
  vaultManager,
  config,
  logger,
  activityEnabled ? activityStore : undefined,
  activityEnabled ? vaultConfigStore : undefined,
  oauthService === undefined ? undefined : () => oauthService!.cleanup(),
  () => errorReportStore.purge(errorReportRetentionDays),
)

// SSE route registration (realtime events endpoint)
const sseRoutes = createSseRoutes({
  connectionManager: realtimeConnectionManager,
  eventBus,
  presenceService,
  authMiddleware,
  sseTicketStore,
  logger,
})
app.route('/api/v1', sseRoutes)

// Wire vault:change events → statistics cache invalidation via subscriber
eventBus.subscribe('vault:change', (options) => {
  if (options.payload['vaultId']) {
    statisticsService.invalidateCache(options.payload['vaultId'] as string)
  }
})

// --- Initialize & Start Server ---

// Load session index from filesystem
await sessionStore.loadIndex()
sessionIndexReady = true

// Periodically sweep expired session files — nothing else calls cleanup(),
// so without this, sessions nobody revisits (an abandoned tab, a token that
// expired and was never used again) would accumulate on disk indefinitely.
sessionStore.startCleanup(SESSION_CLEANUP_INTERVAL_MS)

// Load conversation index from filesystem
await conversationStore.loadIndex()

// Load unread index from filesystem
await unreadStore.loadIndex()

// Ensure default admin account exists
await ensureDefaultAdmin(userRepository, logger)

// Initialize vaults
await vaultService.initializeVaults()

// Vault registry ready — link indexes are no longer loaded eagerly here; each
// one is lazily created and loaded by linkIndexCache on first access.
await vaultRegistry.load()
vaultRegistryReady = true

// Mail-import accounts used to belong to a vault; move them to the vault's owner (idempotent).
await migrateMailImportToOwners({
  dataDir: serverConfig.dataDir,
  vaultRegistry,
  configStore: mailImportConfigStore,
  statusStore: mailImportStatusStore,
  importedStore: mailImportedStore,
  oauthProviders: mailOAuthProviders,
  secretStore: moduleSecretStore,
  logger,
}).catch((error: unknown) => {
  logger.error('Mail-import migration failed', { error: error instanceof Error ? error.message : String(error) })
})

// Timeline settings and the Google key used to belong to a vault too; same move (idempotent).
await migrateTimelineToOwners({
  vaultRegistry,
  config: timelineConfigStore,
  secretStore: moduleSecretStore,
  logger,
}).catch((error: unknown) => {
  logger.error('Timeline migration failed', { error: error instanceof Error ? error.message : String(error) })
})

// OwnTracks settings and token used to belong to a vault too; same move (idempotent).
await migrateOwnTracksToOwners({
  vaultRegistry,
  config: ownTracksConfigStore,
  secretStore: moduleSecretStore,
  logger,
}).catch((error: unknown) => {
  logger.error('OwnTracks migration failed', { error: error instanceof Error ? error.message : String(error) })
})

// Calendar accounts used to belong to a vault too; same move (idempotent).
await migrateCalendarToOwners({
  dataDir: serverConfig.dataDir,
  vaultRegistry,
  accounts: calendarAccountStore,
  oauthProviders: calendarOAuthProviders,
  secretStore: moduleSecretStore,
  logger,
}).catch((error: unknown) => {
  logger.error('Calendar migration failed', { error: error instanceof Error ? error.message : String(error) })
})

// Remove calendar/mail-import accounts, secrets and statuses that earlier failures left without their
// counterpart. Runs before the server listens, so no create is in flight (idempotent, never throws).
await new OrphanAccountSweep({
  calendarAccounts: calendarAccountStore,
  mailConfigs: mailImportConfigStore,
  mailStatuses: mailImportStatusStore,
  mailImported: mailImportedStore,
  secrets: moduleSecretStore,
  calendarSecretModuleId: CALENDAR_SECRET_MODULE_ID,
  mailSecretModuleId: MAIL_IMPORT_SECRET_MODULE_ID,
  logger,
}).run().catch((error: unknown) => {
  logger.error('Orphan account sweep failed', { error: error instanceof Error ? error.message : String(error) })
})

// Set up link index hook on VaultController for incremental updates.
// Held in a named const because the MCP tool handlers (4c above) reuse it via
// closure — an MCP write/delete has to keep the index in sync just like a REST
// one, or its tags and properties linger in the Graph and the context panel.
const linkIndexHook = {
  onFileSaved(vaultId: string, filePath: string, content: string): void {
    let linkIndex = getLinkIndex(vaultId)
    // Create link index on-demand for newly created vaults
    if (!linkIndex) {
      const entry = vaultRegistry.findById(vaultId)
      if (entry) {
        linkIndex = linkIndexCache.createFresh(entry.id, entry.storagePath, entry.name)
      }
    }
    if (linkIndex) {
      linkIndex.updateFile(filePath, content).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('Link index updateFile failed', { vaultId, filePath, error: message })
      })
    }
  },
  async onFileDeleted(vaultId: string, filePath: string): Promise<void> {
    // Awaited by the callers: a public link must be gone before a new note can be created at this path.
    try {
      await publicShareService.onFileDeleted(vaultId, filePath)
    } catch (error) {
      logger.error('Public share cleanup failed', { vaultId, filePath, error: error instanceof Error ? error.message : String(error) })
    }
    const linkIndex = getLinkIndex(vaultId)
    if (linkIndex) {
      linkIndex.removeFile(filePath).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('Link index removeFile failed', { vaultId, filePath, error: message })
      })
    }
  },
  onFileRestored(vaultId: string, filePath: string): void {
    // Inverse of onFileDeleted: the file is back on disk but the index dropped
    // it, so re-read and re-index it. A restored folder is re-read as a whole
    // (same pass as a folder move to the same path).
    const linkIndex = getLinkIndex(vaultId)
    const entry = vaultRegistry.findById(vaultId)
    if (!linkIndex || !entry) return
    const absolutePath = path.join(entry.storagePath, filePath)
    fs.stat(absolutePath)
      .then((stats) => {
        if (stats.isDirectory()) return linkIndex.renameDirectory(filePath, filePath)
        if (!filePath.endsWith('.md') && !filePath.endsWith('.canvas')) return undefined
        return fs.readFile(absolutePath, 'utf-8').then((content) => linkIndex.updateFile(filePath, content))
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('Link index restore failed', { vaultId, filePath, error: message })
      })
  },
  async onFileRenamed(vaultId: string, oldPath: string, newPath: string): Promise<void> {
    // Public links follow the file even when the vault has no link index. Awaited, so the response
    // only goes out once the link points at the new path.
    try {
      await publicShareService.onFileRenamed(vaultId, oldPath, newPath)
    } catch (error) {
      logger.error('Public share rewrite failed', { vaultId, oldPath, newPath, error: error instanceof Error ? error.message : String(error) })
    }
    const linkIndex = getLinkIndex(vaultId)
    const entry = vaultRegistry.findById(vaultId)
    if (!linkIndex || !entry) return Promise.resolve()

    const absolutePath = path.join(entry.storagePath, newPath)
    // The caller only knows a path moved, not what kind of thing it is — a
    // folder has no content to read, and its notes have to be re-homed one
    // level down instead.
    return fs.stat(absolutePath)
      .then((stats) => {
        if (stats.isDirectory()) {
          return linkIndex.renameDirectory(oldPath, newPath)
        }
        if (newPath.endsWith('.md') || newPath.endsWith('.canvas')) {
          return fs.readFile(absolutePath, 'utf-8')
            .then((content) => linkIndex.renameFile(oldPath, newPath, content))
        }
        // Renamed out of the indexed formats (`Note.md` → `Note.txt`), or never
        // indexed to begin with — drop any entry the old path still holds.
        return linkIndex.removeFile(oldPath)
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('Link index renameFile failed', { vaultId, oldPath, newPath, error: message })
      })
  },
  migrateLinks(vaultId: string, oldPath: string, newPath: string, oldTree: DirectoryTree) {
    return linkMigrationService.migrateLinks(vaultId, oldPath, newPath, oldTree)
  },
}

vaultController.setLinkIndexHook(linkIndexHook)

// Set up vault deletion hook for resource cleanup (plugin data, secrets, public links, link index).
vaultController.setVaultDeletionHook(createVaultDeletionHook({
  pluginStore,
  keychainService,
  mailImportOwnerData,
  publicShareService,
  linkIndexCache,
  timelineOwnerData,
  ownTracksOwnerData,
  whatsAppOwnerData,
  preferences: preferencesStore,
  gitSyncVaultData: createGitSyncVaultCleanup({ configStore: gitSyncConfigStore, statusStore: gitSyncStatusStore, secretStore: moduleSecretStore, secretModuleId: GIT_SYNC_SECRET_MODULE_ID }),
  logger,
}))

/**
 * Parses a raw `Cookie` header into a name → value map. Used only by the
 * SSE interceptor below, which runs on raw node:http before Hono (and its
 * `hono/cookie` helpers) ever see the request.
 */
function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (header === undefined) {
    return cookies
  }
  for (const pair of header.split(';')) {
    const separatorIndex = pair.indexOf('=')
    if (separatorIndex === -1) continue
    const name = pair.slice(0, separatorIndex).trim()
    const value = pair.slice(separatorIndex + 1).trim()
    if (name.length > 0) {
      cookies[name] = decodeURIComponent(value)
    }
  }
  return cookies
}

// Create the Hono request listener for non-MCP requests
const honoListener = getRequestListener(app.fetch)

// Create HTTP server with MCP and SSE interception
const server = createHttpServer(async (req, res) => {
  // Intercept MCP transport requests — handle directly to avoid Hono double-response
  if (req.url === '/api/v1/mcp' && mcpHttpHandler !== null) {
    await mcpHttpHandler(req, res)
    return
  }

  // Intercept SSE events endpoint — handle directly to avoid Hono ERR_HTTP_HEADERS_SENT
  // (Hono's response handler tries to write headers after nodeRes.writeHead() in the SSE route)
  const parsedUrl = new URL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`)
  if (parsedUrl.pathname === '/api/v1/events' && req.method === 'GET') {
    // Authenticate: ticket-based (preferred) or Authorization header / session cookie
    let userId: string | undefined

    const ticket = parsedUrl.searchParams.get('ticket')
    if (ticket) {
      const result = sseTicketStore.redeem(ticket)
      if (!result.valid || !result.userId) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: 'INVALID_TICKET', message: 'SSE ticket is invalid or expired', timestamp: new Date().toISOString() }))
        return
      }
      userId = result.userId
    } else {
      // Fallback: Authorization header or the HttpOnly session cookie. This is
      // raw node:http, not Hono, so there's no getCookie() helper — parse the
      // Cookie header by hand.
      const authHeader = req.headers['authorization']
      const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined
      const cookieToken = parseCookieHeader(req.headers['cookie'])[SESSION_COOKIE_NAME]
      const sessionToken = bearerToken ?? cookieToken

      if (!sessionToken) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: 'UNAUTHORIZED', message: 'Missing authentication', timestamp: new Date().toISOString() }))
        return
      }

      const session = await authService.validateSession(sessionToken)
      if (!session) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: 'UNAUTHORIZED', message: 'Invalid or expired token', timestamp: new Date().toISOString() }))
        return
      }
      userId = session.userId
    }

    const lastEventId = req.headers['last-event-id'] as string | undefined

    // Register connection
    let connectionId: string
    try {
      connectionId = realtimeConnectionManager.register(userId, res, lastEventId)
    } catch (error) {
      if (error instanceof ConnectionLimitError) {
        res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '30' })
        res.end(JSON.stringify({ code: error.code, message: error.message, timestamp: new Date().toISOString() }))
        return
      }
      throw error
    }

    logger.info('SSE connection established', { connectionId, userId })

    // Set SSE headers
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    })

    // Send presence:init
    try {
      const visibleUsers = await presenceService.getVisibleOnlineUsers(userId)
      const initEvent: SseEvent = {
        type: 'presence:init',
        id: eventBus.nextEventId(),
        data: { type: 'presence:init', payload: { onlineUsers: visibleUsers }, timestamp: new Date().toISOString() },
        timestamp: new Date().toISOString(),
      }
      const json = JSON.stringify(initEvent.data)
      res.write(`event: ${initEvent.type}\nid: ${initEvent.id}\ndata: ${json}\n\n`)
    } catch (err) {
      logger.error('Failed to send presence:init', { connectionId, userId, error: String(err) })
    }

    // Replay missed events
    if (lastEventId) {
      try {
        const missedEvents = eventBus.getEventsSince(userId, lastEventId)
        for (const event of missedEvents) {
          const json = JSON.stringify(event.data)
          res.write(`event: ${event.type}\nid: ${event.id}\ndata: ${json}\n\n`)
        }
      } catch (err) {
        logger.error('Failed to replay events', { connectionId, userId, error: String(err) })
      }
    }

    // Cleanup on disconnect
    res.on('close', () => {
      logger.debug('SSE connection closed', { connectionId, userId })
      realtimeConnectionManager.remove(connectionId)
    })

    // Do NOT call res.end() — connection stays open
    return
  }

  // All other requests go through Hono
  await honoListener(req, res)
})

server.listen(serverConfig.port, serverConfig.host, () => {
  logger.info('Server started', { host: serverConfig.host, port: serverConfig.port })

  // Start periodic cleanup job (trash purge + version pruning)
  cleanupJob.start()

  // Start plugin store update checker (periodic background checks)
  if (pluginStoreConfig.autoCheckInterval > 0) {
    updateChecker.start()
  }

  // Start git-sync and mail-import schedulers (no-op for vaults with no configured remotes/accounts)
  gitSyncScheduler.start()
  mailImportScheduler.start()

  // Bring back the WhatsApp links of users who linked their phone (cold toggle: read at start only)
  if (featureToggleService.isEnabled('whatsapp')) {
    whatsAppService.startLinked().then((started) => {
      if (started > 0) logger.info('WhatsApp links restored', { users: started })
    }).catch((error: unknown) => {
      logger.error('Could not restore the WhatsApp links', { error: error instanceof Error ? error.message : String(error) })
    })
  }
})

// --- Graceful Shutdown ---

const gracefulShutdown = async (signal: string, exitCode = 0): Promise<void> => {
  logger.info('Received shutdown signal', { signal })

  // Stop periodic cleanup job
  cleanupJob.stop()

  // Write the OwnTracks days that are still waiting for their timer
  await ownTracksService.flush().catch((error: unknown) => {
    logger.warn('Could not write the pending OwnTracks days at shutdown', { error: error instanceof Error ? error.message : String(error) })
  })

  // Close the WhatsApp links (the login keys stay) and save their chat lists
  await whatsAppService.stopAll().catch((error: unknown) => {
    logger.warn('Could not stop the WhatsApp links at shutdown', { error: error instanceof Error ? error.message : String(error) })
  })

  // Write pending error-report summaries
  await errorReportStore.flush().catch((error: unknown) => {
    logger.warn('Could not write the pending error-report summaries at shutdown', { error: error instanceof Error ? error.message : String(error) })
  })

  // Stop git-sync and mail-import schedulers
  gitSyncScheduler.stop()
  mailImportScheduler.stop()

  // Stop the session store's expired-file sweep
  sessionStore.stopCleanup()

  // Stop plugin store update checker
  updateChecker.stop()

  // Stop rate limiters' and the replay buffer's periodic cleanup sweeps
  sseRateLimiter.destroy()
  replayBuffer.destroy()
  chatRateLimiter.destroy()
  mcpRateLimiter?.destroy()
  mcpHttpHandler?.destroy()
  proxyRateLimiter.destroy()
  writeRateLimit.destroy()

  // Shutdown realtime connections (sends server:shutdown event, closes all streams)
  await realtimeConnectionManager.shutdown()

  server.close(() => {
    logger.info('Server closed')
    process.exit(exitCode)
  })
}

process.on('SIGTERM', () => { gracefulShutdown('SIGTERM').catch(() => process.exit(1)) })
process.on('SIGINT', () => { gracefulShutdown('SIGINT').catch(() => process.exit(1)) })

/** Grace period for gracefulShutdown() to finish before a fatal error forces the process down anyway. */
const FATAL_SHUTDOWN_TIMEOUT_MS = 10_000

/**
 * Handles unhandledRejection/uncaughtException: logs the failure, then tears the process
 * down via gracefulShutdown. These handlers exist to make the failure visible and exit
 * cleanly, not to keep an already-broken process alive — a `.unref()`'d timer forces
 * `process.exit(1)` if gracefulShutdown itself hangs in the broken state.
 */
function handleFatalError(kind: 'unhandledRejection' | 'uncaughtException', error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  const stack = error instanceof Error ? error.stack : undefined
  logger.error(`Fatal error: ${kind}`, stack !== undefined ? { message, stack } : { message })

  setTimeout(() => {
    logger.error('gracefulShutdown did not complete in time — forcing exit', { kind })
    process.exit(1)
  }, FATAL_SHUTDOWN_TIMEOUT_MS).unref()

  gracefulShutdown(kind, 1).catch(() => process.exit(1))
}

process.on('unhandledRejection', (reason) => { handleFatalError('unhandledRejection', reason) })
process.on('uncaughtException', (error) => { handleFatalError('uncaughtException', error) })
