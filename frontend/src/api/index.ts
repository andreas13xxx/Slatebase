import type { VaultInfo, DirectoryTree, FileContent, FileSaveResult, AppError, Conversation, PaginatedConversations, PaginatedMessages, Message, GraphData, GraphMeta, GraphQueryOptions, BacklinksResponse, ActivityPage, ActivityQueryParams, ActivityDayCount, WelcomeVaultResult } from '../types'
import { announceContentDelete } from '../state/contentDeleteBridge'
import type { PublicUserInfo, AvatarType } from '../state/authState'
import type { PropertyType, PropertyTypeRegistry } from '../state/propertyTypes'
import type { BaseQuerySpecWire, BaseQueryResultWire } from '@slatebase/shared-contracts'
import type { ErrorReportBatch } from '../error-reporting/types'
import type { CreatedPublicShare, EmbedPreviewEntry, PublicShareSummary } from '../public-share/types'

/**
 * Login response returned by the backend on successful authentication.
 */
export interface LoginResponse {
  token: string
  csrfToken: string
  user: PublicUserInfo
  expiresAt: string
}

/**
 * Session information for the session management UI.
 */
export interface SessionInfo {
  sessionId: string
  userAgent: string
  ipAddress: string
  createdAt: string
  lastActivity: string
}

/**
 * Data for updating the user profile.
 */
export interface UpdateProfileData {
  displayName?: string
  email?: string
  avatarUrl?: string
  avatarType?: AvatarType
  avatarColor?: string
  avatarData?: string
  avatarDicebear?: string
  preferredLanguage?: 'de' | 'en'
  colorScheme?: 'light' | 'dark' | 'system'
}

/**
 * Result item from user search (public info subset).
 */
export interface UserSearchResult {
  userId: string
  username: string
  displayName: string
}

/**
 * Public MCP token info returned by the backend (no raw token value).
 */
export interface McpTokenInfo {
  tokenId: string
  name: string
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  status: 'active' | 'expired' | 'revoked'
  maskedToken: string
}

/**
 * Result of creating a new MCP token (includes raw token, shown only once).
 */
export interface McpTokenCreateResult {
  token: string
  tokenId: string
  name: string
  expiresAt: string
}

/**
 * Tag information returned by the vault tags endpoint.
 */
export interface VaultTagInfo {
  name: string
  count: number
  files: string[]
}

/**
 * Response from the vault tags API endpoint.
 */
export interface VaultTagsResponse {
  tags: VaultTagInfo[]
}

/** Outcome of renaming a tag across a vault (`POST /vaults/:vaultId/tags/rename`). */
export interface TagRenameResponse {
  /** Notes that were rewritten, with the number of tags changed in each. */
  renamedFiles: Array<{ path: string; replacements: number }>
  /** Notes that could not be rewritten. */
  failedFiles: Array<{ path: string; reason: string }>
}

/**
 * One alias→path entry from the vault aliases API endpoint.
 */
export interface VaultAliasEntry {
  alias: string
  path: string
}

/**
 * Response from the vault aliases API endpoint.
 */
export interface VaultAliasesResponse {
  aliases: VaultAliasEntry[]
}

// ─── Plugin Store Types ───────────────────────────────────────────────────────

/** Entry from community-plugins.json */
export interface CommunityPluginEntry {
  id: string
  name: string
  author: string
  description: string
  repo: string
}

/** Remote plugin manifest from GitHub */
export interface RemotePluginManifest {
  id: string
  name: string
  version: string
  minAppVersion?: string
  author?: string
  description?: string
  isDesktopOnly?: boolean
  [key: string]: unknown
}

/** Update info for a single plugin */
export interface PluginUpdateInfo {
  pluginId: string
  installedVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseUrl: string
  repo: string
}

/** Update check result */
export interface UpdateCheckResult {
  plugins: PluginUpdateInfo[]
  checkedAt: string
  errors: Array<{ pluginId: string; reason: string }>
}

/** Bulk update result */
export interface BulkUpdateResult {
  updated: PluginInstallResult[]
  failed: Array<{ pluginId: string; reason: string }>
}

/** Release stats for a single plugin */
export interface PluginReleaseStats {
  pluginId: string
  downloads: number
  updatedAt: string
}

/** Aggregated stats response from the backend */
export interface PluginStatsResponse {
  stats: Record<string, PluginReleaseStats>
  cachedAt: string
}

// ─── Plugin Types ─────────────────────────────────────────────────────────────

/**
 * Obsidian-compatible plugin manifest.
 */
export interface PluginManifest {
  id: string
  name: string
  version: string
  minAppVersion?: string
  author?: string
  description?: string
  [key: string]: unknown
}

/**
 * Result of uploading/installing a plugin.
 */
export interface PluginInstallResult {
  pluginId: string
  manifest: PluginManifest
  isUpgrade: boolean
  /** Warnings about detected patterns in the bundle (non-blocking) */
  warnings?: string[]
}

/**
 * Plugin permissions configuration.
 */
export interface PluginPermissions {
  network: boolean
  networkAllowlist: string[]
  filesystemWrite: boolean
  domManipulation: boolean
}

/**
 * Plugin registry data (persisted activation state and permissions).
 */
export interface PluginRegistryData {
  version: 1
  plugins: Record<string, {
    status: string
    permissions: PluginPermissions
    compatibilityLevel: string
    installedAt: string
    updatedAt: string
    error?: string
    /** True if the plugin bundle contains eval()/new Function() patterns (security indicator) */
    hasEvalUsage?: boolean
  }>
}

/** Metadata for a single stored CSS snippet. */
export interface SnippetMeta {
  /** Filename without the `.css` extension. */
  id: string
  /** Full filename, e.g. `dark-accent.css`. */
  filename: string
  /** Byte size of the CSS content. */
  size: number
  /** ISO 8601 timestamp of the last write. */
  updatedAt: string
}

/** CSS snippet activation registry (persisted per vault). */
export interface SnippetRegistryData {
  version: 1
  snippets: Record<string, { enabled: boolean; updatedAt: string }>
}

/** Obsidian theme manifest fields Slatebase reads (`.obsidian/themes/<id>/manifest.json`). */
export interface ThemeManifest {
  name: string
  version?: string
  author?: string
  authorUrl?: string
  minAppVersion?: string
}

/** Metadata for one Obsidian theme found in a vault's `.obsidian/themes/` folder. */
export interface ThemeMeta {
  /** Folder name, e.g. `Things`. */
  id: string
  manifest: ThemeManifest
  /** Byte size of `theme.css`. */
  size: number
  updatedAt: string
  /** Hostnames the CSS loads resources from via `@import` / `url(...)`. */
  externalHosts: string[]
  /** True if the CSS has a Style Settings (`/* @settings`) block: the theme offers options through that plugin. */
  hasStyleSettings: boolean
}

/** One entry of Obsidian's community theme catalog, as served by the theme store. */
export interface CommunityTheme {
  name: string
  author: string
  /** GitHub `owner/repo`; the key for install and screenshot requests. */
  repo: string
  modes: Array<'dark' | 'light'>
  /** Old-style theme (mostly without installable files). */
  legacy: boolean
  /** Download count from Obsidian's statistics; missing when unknown. */
  downloads?: number
}

/** The community catalog. `stale` means GitHub could not be reached and the last known list is shown. */
export interface CommunityThemeCatalog {
  themes: CommunityTheme[]
  stale: boolean
}

/** Body of `POST /vaults/:vaultId/public-shares`. */
export interface CreatePublicShareInput {
  path: string
  /** ISO timestamp in the future. */
  expiresAt?: string
  password?: string
}

/** Body of `PUT /vaults/:vaultId/public-shares/:id`; `null` removes the value, a missing key leaves it. */
export interface UpdatePublicShareInput {
  expiresAt?: string | null
  password?: string | null
}

/** An installed theme with a newer version in the catalog. */
export interface ThemeStoreUpdate {
  themeId: string
  name: string
  repo: string
  installedVersion: string
  latestVersion: string
}

/** Result of the theme update check. Failed lookups are warnings, never "up to date". */
export interface ThemeUpdateCheck {
  updates: ThemeStoreUpdate[]
  /** Installed catalog themes whose version could not be compared. */
  unknown: string[]
  warnings: string[]
  checked: number
  checkedAt: string
}

/** Options for installing a catalog theme. */
export interface InstallStoreThemeOptions {
  /** Overwrite an installed theme with the same folder name. */
  replace?: boolean
  /** Make the theme the vault's active theme. */
  activate?: boolean
  /** Folder of the installed theme to update in place (the update check reports it). */
  themeId?: string
}

/** URL of a catalog theme's screenshot (served by the backend, so the browser never contacts GitHub). */
export function storeThemeScreenshotUrl(repo: string): string {
  return `/api/v1/theme-store/screenshot?repo=${encodeURIComponent(repo)}`
}

/** Git-sync authentication method: an HTTPS personal access token or an SSH private key. */
/** What the server does with an import target that already exists. */
export type ImportConflictPolicy = 'fail' | 'skip' | 'overwrite'

export type GitAuthMethod = 'https-token' | 'ssh-key'

/** A single Git remote configured for a vault (credential is write-only, never returned). */
/** A point on the map. */
export interface TimelinePointInfo {
  lat: number
  lon: number
}

/** Means of transport of a timeline trip. */
export type TimelineModeId = 'car' | 'walk' | 'bike' | 'train' | 'bus' | 'plane' | 'metro' | 'tram' | 'ferry' | 'moto' | 'other'

/** One row of a timeline day. `key` names it (kind and start to the minute). */
export interface TimelineEntryInfo {
  key: string
  kind: 'visit' | 'trip'
  startTime: string
  endTime: string
  endNextDay: boolean
  name: string
  semantic: 'home' | 'work' | 'other' | null
  point: TimelinePointInfo | null
  mode: TimelineModeId | null
  distanceM: number | null
  from: TimelinePointInfo | null
  to: TimelinePointInfo | null
  edited: boolean
}

/** A timeline day. `etag` is the version of its file; a change must name it. */
export interface TimelineDayInfo {
  date: string
  exists: boolean
  etag: string
  entries: TimelineEntryInfo[]
}

/** A place a person can pick. */
export interface TimelinePlaceChoiceInfo {
  label: string
  name: string
  point: TimelinePointInfo
}

/** An entry typed by hand. */
export interface TimelineNewEntryInfo {
  kind: 'visit' | 'trip'
  startTime: string
  endTime: string
  endNextDay?: boolean
  name?: string
  point?: TimelinePointInfo
  mode?: TimelineModeId
  from?: TimelinePointInfo
  to?: TimelinePointInfo
  distanceM?: number
}

/** A change to one entry: a stay's name and place, or a trip's means of transport. */
export interface TimelineEntryPatchInfo {
  name?: string
  point?: TimelinePointInfo
  mode?: TimelineModeId
}

/** WhatsApp settings of the signed-in user. */
export interface WhatsAppConfigInfo {
  /** Own vault the notes go to; `null` until one is chosen. */
  vaultId: string | null
  folder: string
  timezone: string
  /** Write new messages into the vault by itself. */
  autoImport: boolean
}

export type WhatsAppConnectionState = 'off' | 'connecting' | 'qr' | 'open' | 'closed' | 'logged-out'

/** State of the user's link to WhatsApp. `qr` is the text of the pairing code while `state` is `qr`. */
export interface WhatsAppStatusInfo {
  state: WhatsAppConnectionState
  qr: string | null
  linked: boolean
  account: string | null
  lastError: string | null
  historyProgress: number | null
  chats: number
  messages: number
  /** Most chats kept; once `chats` reaches it, messages of new chats are dropped. */
  chatLimit: number
}

export type WhatsAppMessageKindInfo = 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location' | 'contact' | 'other'

export interface WhatsAppChatInfo {
  id: string
  name: string
  isGroup: boolean
  /** Epoch seconds of the newest message. */
  lastTs: number
  count: number
  /** Incoming messages that arrived since the chat was last opened in Slatebase. */
  unread: number
  /** Pinned on the phone; the server lists such chats first. */
  pinned: boolean
  /** Text of the newest message, one line; empty for a medium without caption. */
  lastText: string
  lastKind: WhatsAppMessageKindInfo
  /** The newest message is the user's own. */
  lastFromMe: boolean
  /** The newest message was deleted for everyone; `lastText` is empty. */
  lastDeleted?: boolean
}

/** Whether a person is online; `lastSeen` (epoch seconds) is `null` when they hide it. */
export interface WhatsAppPresenceInfo {
  online: boolean
  lastSeen: number | null
}

/** What the contact modal shows. */
export interface WhatsAppContactInfoData {
  id: string
  name: string
  /** `book`: saved in the phone's address book; `push`: the name the person chose in WhatsApp. */
  nameKind: 'book' | 'push' | null
  isGroup: boolean
  /** Digits of the phone number; `null` when the chat is not known by its number. */
  phone: string | null
  /** The person's "about" text; `null` when none, hidden, or the connection is down. */
  about: string | null
}

export interface WhatsAppMessageInfo {
  id: string
  /** Epoch seconds. */
  ts: number
  fromMe: boolean
  sender: string
  senderName?: string
  kind: WhatsAppMessageKindInfo
  text: string
  fileName?: string
  /** The stored medium, when there is one. */
  media?: { file: string; mime: string; size: number }
  /** The medium was not kept when the message came in, but can be fetched on request. */
  mediaLoadable?: boolean
  /** A small preview picture (JPEG) of an image or video is stored; see `fetchWhatsAppThumb`. */
  thumb?: boolean
  /** Emoji reactions, one per sender (`me` is the user). */
  reactions?: WhatsAppReactionInfo[]
  /** Delivery state of the user's own message (the ticks). */
  status?: WhatsAppMessageStatusInfo
  /** Why the state is `error`: WhatsApp's text, or the code word `not_delivered`. */
  statusError?: string
  /** The sender changed the text after sending it. */
  edited?: boolean
  /** Deleted for everyone: the server sends no text. */
  deleted?: boolean
}

/** Delivery state of an own message, in the order it moves (`error` is outside it). */
export type WhatsAppMessageStatusInfo = 'pending' | 'sent' | 'delivered' | 'read' | 'played' | 'error'

/** One person's emoji reaction to a message. */
export interface WhatsAppReactionInfo {
  sender: string
  emoji: string
  /** Epoch seconds. */
  ts: number
}

export interface WhatsAppMessagePageInfo {
  messages: WhatsAppMessageInfo[]
  hasMore: boolean
}

/** Why a preview reload ended without every preview (the client shows a concrete text for each). */
export type WhatsAppPreviewReloadReasonInfo = 'none_missing' | 'all_filled' | 'no_more_history' | 'phone_silent' | 'not_connected' | 'request_failed' | 'busy' | 'cooldown'

/** State of the "reload previews" run of one chat. */
export interface WhatsAppPreviewReloadInfo {
  state: 'idle' | 'running' | 'done'
  /** Messages without a preview when the run began. */
  missing: number
  /** Previews filled so far. */
  filled: number
  reason: WhatsAppPreviewReloadReasonInfo | null
  /** The concrete cause for `request_failed`. */
  detail?: string
}

export interface WhatsAppImportResultInfo {
  chats: number
  messages: number
  files: number
}

/** OwnTracks settings of the signed-in user. The token itself never comes back. */
export interface OwnTracksConfigInfo {
  /** Own vault the places go to; `null` until one is chosen. */
  vaultId: string | null
  folder: string
  dailyNote: boolean
  minStayMinutes: number
  maxAccuracyM: number
  timezone: string
  placeNames: boolean
  routes: boolean
  tokenSet: boolean
  /** Id the phone's address ends with: `<origin>/api/v1/owntracks/<feedId>`. */
  feedId: string
}

/** What the OwnTracks feed did lately. Times in epoch ms. */
export interface OwnTracksStatusInfo {
  lastPointAt: number | null
  lastDevice: string | null
  pointsToday: number
  rejected: Record<'invalid' | 'future' | 'accuracy' | 'duplicate' | 'limit', number>
  lastError: string | null
  /** The run that writes every day again, or `null` when none ran since the server started. */
  rewrite: { running: boolean; done: number; total: number } | null
}

/** A place OwnTracks knows by name: a spot, a radius in meters and a label. */
export interface OwnTracksPlaceInfo {
  id: string
  lat: number
  lon: number
  radius: number
  name: string
  /** The owner has checked the place; places the name service added by itself are not. */
  confirmed: boolean
}

/** A spot the phone stayed at that no known place covers yet. */
export interface OwnTracksSpotInfo {
  lat: number
  lon: number
  visits: number
  /** Total time spent here, in ms. */
  ms: number
  name: string | null
  /** Latest day with a stay here (`YYYY-MM-DD`). */
  lastDate: string
}

/** A name the name service offers near a spot. */
export interface OwnTracksSuggestionInfo {
  name: string
  lat: number
  lon: number
}

/** One request the OwnTracks feed received lately, with its raw body and what became of it. */
export interface OwnTracksRecentInfo {
  receivedAt: number
  device: string | null
  result: 'stored' | 'ignored' | 'invalid' | 'future' | 'accuracy' | 'duplicate' | 'limit'
  raw: string
  truncated: boolean
}

/** Timeline settings of the signed-in user. */
export interface TimelineConfigInfo {
  /** Own vault the day files go to; `null` until one is chosen. */
  vaultId: string | null
  targetFolder: string
  geocoder: 'none' | 'osm' | 'google'
  routes: boolean
  /** Whether a Google Places key is stored. The key itself never comes back. */
  googleKeySet: boolean
}

/** Progress of naming the places of a vault. */
export interface TimelineNamingStatus {
  state: 'idle' | 'running' | 'done' | 'error'
  done: number
  total: number
  failed: number
  filesChanged: number
  error?: string
}

/** Outcome of a timeline import. */
export interface TimelineImportResultInfo {
  daysCreated: number
  daysUpdated: number
  daysUnchanged: number
  daysSkipped: Array<{ date: string; reason: string }>
  entriesAdded: number
  entriesSkipped: number
  rowsInvalid: Array<{ row: number; reason: string }>
  rowsInvalidTotal: number
  rowsIgnored: number
  /** Why the overview was not written (e.g. a note of the user's own is there). */
  overviewSkipped?: string
  /** Days written without their route file, with the reason. The next import retries them. */
  routesSkipped?: Array<{ date: string; reason: string }>
}

export interface GitSyncRemoteInfo {
  id: string
  vaultId: string
  name: string
  remoteUrl: string
  authMethod: GitAuthMethod
  /** Public half of the SSH key, derived server-side for display (copy into GitHub as a deploy key). `null` for https-token remotes. */
  publicKey: string | null
  intervalMinutes: number
  enabled: boolean
  createdAt: string
  updatedAt: string
}

/** A freshly generated ed25519 keypair — the private key is returned once to be submitted via create/update, never persisted by the generate call itself. */
export interface GeneratedSshKeyPair {
  privateKey: string
  publicKey: string
}

/** A vault's git-sync setup: the shared local branch and its remotes. */
export interface GitSyncVaultInfo {
  branch: string
  remotes: GitSyncRemoteInfo[]
}

/** Last-run status for a single git-sync remote. */
export interface GitSyncRemoteStatusInfo {
  remoteId: string
  lastRunAt: string | null
  lastResult: 'success' | 'error' | 'conflict' | null
  lastError: string | null
  conflictFiles: string[]
  /** Files brought in by the last successful merge. `null` when not applicable (error/conflict/no run yet). */
  lastPulledFiles: number | null
  /** Files committed locally and pushed in the last successful run. `null` when not applicable. */
  lastPushedFiles: number | null
}

/** Result of a single git-sync run (manual trigger response). */
export interface GitSyncRunOutcome {
  result: 'success' | 'error' | 'conflict'
  error?: string
  conflictFiles?: string[]
  pulledFiles?: number
  pushedFiles?: number
}

export interface CreateGitSyncRemoteInput {
  name: string
  remoteUrl: string
  authMethod: GitAuthMethod
  /** Personal access token (https-token) or private key contents (ssh-key). Write-only. */
  credential: string
  intervalMinutes: number
  enabled?: boolean
}

export interface UpdateGitSyncRemoteInput {
  name?: string
  remoteUrl?: string
  authMethod?: GitAuthMethod
  credential?: string
  intervalMinutes?: number
  enabled?: boolean
}

/** A single IMAP mail-import account of the user (password is write-only, never returned). */
export interface MailImportConfigInfo {
  id: string
  /** Target vault: the user's own vault the mails are written into. */
  vaultId: string
  name: string
  host: string
  port: number
  secure: boolean
  username: string
  mailbox: string
  targetFolder: string
  intervalMinutes: number
  enabled: boolean
  /** Absent = password account. */
  authKind?: 'password' | 'oauth'
  provider?: 'google' | 'microsoft'
  /** True once the provider refused the stored sign-in. */
  needsReauth?: boolean
  createdAt: string
  updatedAt: string
}

/** Last-run status for a single mail-import config. */
export interface MailImportRunStatusInfo {
  configId: string
  lastRunAt: string | null
  lastResult: 'success' | 'error' | null
  lastError: string | null
  /** Unread messages found in the mailbox on the last run (before any per-message failures). */
  lastFoundCount: number
  lastImportedCount: number
}

/** One node of an IMAP account's mailbox folder tree, for a folder picker. */
export interface MailboxTreeNode {
  /** Exact IMAP path — this is the value to use as `mailbox` in a mail-import config. */
  path: string
  name: string
  selectable: boolean
  children: MailboxTreeNode[]
}

/** Result of a single mail-import run (manual trigger response). */
export interface MailImportRunOutcome {
  result: 'success' | 'error'
  error?: string
  foundCount: number
  importedCount: number
}

/** One row of a mailbox listing in the mail view. */
export interface MailSummaryInfo {
  uid: number
  subject: string
  from: string
  date: string | null
  seen: boolean
  hasAttachment: boolean
  size: number
  messageId: string
  /** True when this mail was already written to the vault. */
  imported: boolean
}

export interface MailListPageInfo {
  messages: MailSummaryInfo[]
  /** UID cursor for the next page; null on the last page. */
  nextBefore: number | null
}

export interface MailAttachmentInfo {
  index: number
  filename: string
  contentType: string
  size: number
}

/** One mail's content for the reading pane. `html` is raw and must be sanitized before display. */
export interface MailDetailInfo {
  subject: string
  from: string
  to: string
  cc: string
  date: string
  text: string
  html: string
  attachments: MailAttachmentInfo[]
}

export interface MailImportItemResultInfo {
  uid: number
  status: 'imported' | 'duplicate' | 'error'
  notePath?: string
  error?: string
}

export type MailOAuthProviderId = 'google' | 'microsoft'

/** One provider's OAuth app of a vault (the vault owner's own). The secret itself is never returned. */
export interface OAuthAppInfo<P extends string> {
  provider: P
  clientId: string
  secretSet: boolean
  /** True when sign-in can start: client id and secret set and a redirect address exists. */
  configured: boolean
}

/** A vault's OAuth apps plus the redirect URI to register at the provider (null without a public address). */
export interface OAuthAppsInfo<P extends string> {
  providers: OAuthAppInfo<P>[]
  redirectUri: string | null
}

export type CalendarProviderId = 'google'

/** A connected calendar account of a user (tokens never leave the server). */
export interface CalendarAccountInfo {
  id: string
  provider: CalendarProviderId
  /** The account's address. */
  name: string
  /** True when the provider refused the stored sign-in. */
  needsReauth: boolean
}

export interface CalendarInfo {
  id: string
  accountId: string
  name: string
  /** Hex colour such as `#9fe1e7`, or empty. */
  color: string
  primary: boolean
}

/** All-day events carry plain dates (`end` exclusive), timed events RFC 3339 timestamps. */
export interface CalendarEventInfo {
  id: string
  accountId: string
  calendarId: string
  title: string
  start: string
  end: string
  allDay: boolean
  location: string
  description: string
  htmlLink: string
}

/** A failure for one account or calendar that did not stop the others. */
export interface CalendarPartialErrorInfo {
  accountId: string
  calendarId?: string
  code: string
  message: string
}

export interface CreateMailImportConfigInput {
  /** Target vault; must be owned by the user. */
  vaultId: string
  name: string
  host: string
  port: number
  secure: boolean
  username: string
  password: string
  mailbox?: string
  targetFolder?: string
  intervalMinutes: number
  enabled?: boolean
}

export interface UpdateMailImportConfigInput {
  /** Moves the account to another own vault. */
  vaultId?: string
  name?: string
  host?: string
  port?: number
  secure?: boolean
  username?: string
  password?: string
  mailbox?: string
  targetFolder?: string
  intervalMinutes?: number
  enabled?: boolean
}

/**
 * Trash entry info returned by the backend API.
 */
export interface TrashEntryInfo {
  /** Unique ID of the trash entry. */
  id: string
  /** Original relative path within the vault. */
  originalPath: string
  /** ISO 8601 timestamp of deletion. */
  deletedAt: string
  /** Whether the entry is a directory. */
  isDirectory: boolean
}

/** Feature toggle info returned by the public endpoint (name + enabled only). */
export interface FeatureTogglePublicInfo {
  name: string
  enabled: boolean
}

/** Feature toggle state returned by the admin endpoint (full details). */
export interface FeatureToggleState {
  name: string
  enabled: boolean
  type: 'hot' | 'cold'
  description: string
}

/** Result of toggling a feature via admin API. */
export interface FeatureToggleUpdateResult {
  name: string
  enabled: boolean
  restartRequired: boolean
}

/** A recent file entry persisted on the server. */
export interface RecentFileEntry {
  vaultId: string
  path: string
  timestamp: string
}

/** Discriminates what a favorite entry points at. Absent means 'file' (legacy entries). */
export type BookmarkType = 'file' | 'heading' | 'block' | 'search'

/** A favorite entry persisted on the server. */
export interface FavoriteEntry {
  id?: string
  vaultId: string
  path: string
  addedAt: string
  order?: number
  label?: string
  type?: BookmarkType
  heading?: string
  blockId?: string
  searchQuery?: string
  searchCaseSensitive?: boolean
  searchRegex?: boolean
}

/** Which side of the editor the toolbar docks to. */
export type ToolbarPosition = 'left' | 'right'

/** Toolbar preferences, part of the account-wide UI settings. */
export interface ToolbarSettings {
  visible: boolean
  position: ToolbarPosition
  order: string[]
  hidden: string[]
  colors: Record<string, string>
}

/**
 * Account-wide UI settings — Einstellungen → Darstellung. Stored per user on
 * the server so they follow the account rather than the browser.
 */
export interface UserUiSettings {
  statusBarVisible: boolean
  statusBarItems: Record<string, boolean>
  explorerFollowActiveFile: boolean
  toolbar: ToolbarSettings
}

/** Partial UI settings update — one control saves only what it changed. */
export type UserUiSettingsPatch = {
  statusBarVisible?: boolean
  statusBarItems?: Record<string, boolean>
  explorerFollowActiveFile?: boolean
  toolbar?: Partial<ToolbarSettings>
}

/**
 * Settings scoped to one user *and* one vault: reading preferences that belong
 * to the person, but are worth remembering separately per vault. Reached
 * through context menus and the command palette, not the settings panel.
 */
export interface CompanionSettings {
  /** Personal switch; the server-wide feature toggle `companion` gates it as well. */
  enabled: boolean
  /** A built-in id (`COMPANION_CREATURES`) or `custom-<id>` for a creature from the vault. */
  creature: string
  /** Display name shown in speech bubbles (1–30 characters). */
  name: string
  size: 'small' | 'medium' | 'large'
  speed: 'slow' | 'normal' | 'fast'
  whileTyping: 'hide' | 'shrink' | 'none'
  followPointer: boolean
  reminders: {
    break: { enabled: boolean; everyMinutes: number }
    stretch: { enabled: boolean; disabledExercises: string[] }
    daily: { enabled: boolean; time: string }
    snoozeMinutes: number
    quietHours: { enabled: boolean; from: string; to: string }
  }
  wordGoal: { enabled: boolean; perDay: number; show: 'never' | 'onClick' | 'bubble' }
  /** Own reminders (at most 20). */
  customReminders: CompanionCustomReminder[]
  /** Names the open `- [ ]` tasks of today's daily note. */
  taskReminder: { enabled: boolean; time: string }
  /** Pomodoro: the creature sleeps while the user works. */
  focus: { workMinutes: number; breakMinutes: number }
  /** Once a day the creature digs up an old note. */
  noteOfDay: { enabled: boolean; time: string }
  /** Short sounds; off by default. */
  sound: { enabled: boolean; volume: number }
  /** Feeding and petting, mood. */
  care: { enabled: boolean }
  /** Further creatures that live next to the main one (at most 2). */
  extraCreatures: string[]
  /** Streaks and badges; numbers and dates only. */
  progress: CompanionProgress
  /** Reminders already handled today (on any device), so a second device does not repeat them. */
  doneToday: { date: string; keys: string[] }
}

/** What the companion remembers about the user's writing: numbers and dates only. */
export interface CompanionProgress {
  lastDay: string
  streak: number
  bestStreak: number
  totalWords: number
  goalDays: number
  mood: number
  moodDay: string
  badges: string[]
}

/** One reminder the user wrote. */
export interface CompanionCustomReminder {
  id: string
  text: string
  /** Time of day, `HH:mm`. */
  time: string
  repeat: 'daily' | 'weekdays' | 'once'
  enabled: boolean
}

export interface UserVaultSettings {
  /** Dictionary the spellchecker loads (see `editor/spellcheck/protocol.ts`). */
  spellcheckLanguage: string
  /** Dictation language for voice transcription: a Whisper code or 'auto'. */
  transcriptionLanguage: string
  /** Whether a dictation recording is also saved as a vault audio attachment. */
  saveAudioAttachment: boolean
  zoom: number
  /** Client-owned blob; the server stores it verbatim. */
  graph: Record<string, unknown> | null
  /** Client-owned blob; the server stores it verbatim. */
  sidebarPanel: Record<string, unknown> | null
  /** Client-owned blob; the server stores it verbatim. */
  contextPanel: Record<string, unknown> | null
  /** Selected activity-timeline range ('day'|'week'|'month'|'year'); null = default. */
  activityRange: string | null
  /** Whether `![](url)` in a note auto-embeds the page in a sandboxed iframe (default off). */
  webEmbedEnabled: boolean
  /** Whether the file explorer shows its name filter input (Obsidian 1.16 "Show search filter"; default off). */
  explorerSearchFilter: boolean
  /** Calendar view: keys (`accountId:calendarId`) of the calendars the user switched off. */
  hiddenCalendars: string[]
  /** Companion settings of this vault; written as a whole. */
  companion: CompanionSettings
}

/** Partial per-vault settings update. */
export type UserVaultSettingsPatch = Partial<UserVaultSettings>

/** Result of a voice-transcription request. */
export interface TranscriptionResult {
  /** The recognized text. */
  text: string
  /** The language the backend detected (when auto-detection ran). */
  detectedLanguage?: string
}

/** Options for a transcription request. */
export interface TranscribeOptions {
  /** Whisper language code ('de', 'en', …) or 'auto' to let the backend detect. */
  language?: string
}

/** Per-vault configuration. */
export interface VaultConfig {
  templatesDirectory: string
  dailyNotesDirectory: string
  /**
   * Vault path of the daily note template, with `.md` (`daily-notes.json` `template`). Empty = no template.
   */
  dailyNoteTemplate: string
  /** The Moment pattern the vault's `daily-notes.json` names daily notes by; null if it does not say. Read-only. */
  dailyNoteFormat: string | null
  /** Directory for new unique notes (timestamp-prefixed). Empty = vault root. */
  uniqueNoteDirectory?: string
}

/**
 * Outcome of a session probe.
 *
 * The distinction between `dead` and `unknown` is the whole point: only the
 * server saying 401 proves the session is gone. A network failure, a 5xx, or a
 * backend that is restarting proves nothing — treating those as `dead` throws
 * away a session that is still perfectly valid, and the user gets bounced to
 * the login page for what was a two-second hiccup.
 */
export type SessionProbe = 'alive' | 'dead' | 'unknown'

/**
 * Outcome of the startup session bootstrap (`GET /api/v1/auth/session`). The
 * session token itself lives in an HttpOnly cookie sent automatically by the
 * browser — this is how the app finds out, after a reload, whether that
 * cookie is still valid and recovers the (memory-only) CSRF token and user
 * info it can no longer read from storage.
 */
export type SessionBootstrapResult =
  | { status: 'alive'; user: PublicUserInfo; csrfToken: string; expiresAt: string }
  | { status: 'dead' }
  | { status: 'unknown' }

/** A video-call signal as sent to the server. */
export interface CallSignalRequest {
  kind: 'invite' | 'accept' | 'reject' | 'hangup' | 'offer' | 'answer'
  callId: string
  to: string
  /** Session description as a JSON string (offer/answer only). */
  data?: string
}

/** Response of `GET /vaults/:vaultId/markdown-contents`. */
export interface MarkdownContentsResult {
  /** Notes with their text, sorted by path. */
  files: Array<{ path: string; content: string }>
  /** True when a server limit (file count, total size) left notes out. */
  truncated: boolean
  /** Notes left out because they were too large, binary or unreadable. */
  skipped: number
}

/**
 * Interface for the Slatebase API client.
 * All methods throw an AppError on non-2xx responses.
 */
/** Options of {@link IApiClient.saveFile}. */
export interface SaveFileOptions {
  /** `'base64'`: `content` is the base64 form of a binary file's bytes. */
  encoding?: 'base64'
  /** Exclusive create (`If-None-Match: *`): the server answers 409 `CONFLICT` instead of overwriting an existing file. */
  createOnly?: boolean
  /** Modification time to set after the write, in ms since the epoch (`DataWriteOptions.mtime`). */
  mtime?: number
}

/** One direct child of a folder in a {@link VaultEntry} listing. */
export interface VaultEntryChild {
  name: string
  /** Path relative to the vault root. */
  path: string
  type: 'file' | 'folder'
}

/** Stat of any vault path, hidden ones included (`GET /vaults/:id/entries`). */
export type VaultEntry =
  | { exists: false }
  | {
      exists: true
      type: 'file' | 'folder'
      size: number
      mtime: number
      ctime: number
      /** Direct children, only for a folder. */
      children?: VaultEntryChild[]
    }

export interface IApiClient {
  /** Set the CSRF token for state-changing requests. */
  setCsrfToken(csrfToken: string | null): void
  /** Get the current CSRF token. */
  getCsrfToken(): string | null
  /** Set callback invoked when the server confirms the session is gone. */
  setOnSessionExpired(callback: (() => void) | null): void
  /** Lightweight session probe. See {@link SessionProbe} for the three outcomes. */
  probeSession(): Promise<SessionProbe>
  /** Resolves the current session from the HttpOnly cookie. See {@link SessionBootstrapResult}. */
  getSession(): Promise<SessionBootstrapResult>

  // --- Vault methods ---
  fetchVaults(): Promise<VaultInfo[]>
  fetchAllVaults(): Promise<VaultInfo[]>
  fetchVaultTree(vaultId: string): Promise<DirectoryTree>
  fetchFileContent(vaultId: string, filePath: string): Promise<FileContent>
  /**
   * Stats a path and, for a folder, lists its children. Unlike the directory tree it sees dot-prefixed entries
   * (`.obsidian/...`); an empty path is the vault root. A missing path resolves to `{ exists: false }`.
   */
  fetchEntry(vaultId: string, entryPath: string): Promise<VaultEntry>
  /**
   * Text of every visible Markdown note of a vault in one request
   * (`GET /vaults/:vaultId/markdown-contents`). Fills the plugin compat
   * layer's metadata cache at startup. See {@link MarkdownContentsResult}.
   */
  fetchMarkdownContents(vaultId: string): Promise<MarkdownContentsResult>
  createVault(name: string): Promise<VaultInfo>
  deleteVault(vaultId: string): Promise<void>
  /** Renames a vault (owner only). */
  renameVault(vaultId: string, name: string): Promise<VaultInfo>
  /** `targetDir` is the vault-relative folder to import into ('' or omitted = vault root). */
  importFile(vaultId: string, file: File, onConflict?: ImportConflictPolicy, targetDir?: string): Promise<void>
  /** `targetDir` is the vault-relative folder to import into ('' or omitted = vault root). */
  importFolder(vaultId: string, files: FileList, onConflict?: ImportConflictPolicy, targetDir?: string): Promise<void>
  deleteContent(vaultId: string, path: string): Promise<void>
  /**
   * Saves file content. Pass `ifMatch` (an {@link FileContent.etag} from a
   * prior read) to opt into optimistic concurrency: the backend rejects the
   * write with a `CONFLICT` error if the file changed since that read.
   *
   * `options.encoding: 'base64'` marks `content` as the base64 bytes of a binary file, which replace the
   * file (the upload endpoint cannot overwrite).
   */
  saveFile(vaultId: string, filePath: string, content: string, ifMatch?: string, options?: SaveFileOptions): Promise<FileSaveResult>

  /** Moves a file or folder within a vault. */
  moveContent(vaultId: string, sourcePath: string, destinationPath: string): Promise<{ newPath: string }>

  /** Renames a file or folder within a vault. */
  renameContent(vaultId: string, path: string, newName: string): Promise<{ newPath: string }>

  // --- Auth methods ---
  login(username: string, password: string): Promise<LoginResponse>
  logout(): Promise<void>
  getSessions(): Promise<SessionInfo[]>
  invalidateSession(sessionId: string): Promise<void>
  invalidateAllOtherSessions(): Promise<void>
  /** Request a short-lived one-time ticket for SSE connections. */
  getSseTicket(): Promise<{ ticket: string }>
  getProfile(): Promise<PublicUserInfo>
  updateProfile(data: UpdateProfileData): Promise<PublicUserInfo>
  changePassword(currentPassword: string, newPassword: string): Promise<void>
  deleteSelf(password: string): Promise<void>

  // --- User search ---
  searchUsers(query: string): Promise<UserSearchResult[]>

  // --- Chat methods ---
  /** Create a new conversation with the given participant user IDs. */
  createConversation(participantIds: string[]): Promise<Conversation>
  /** List the current user's conversations (paginated). */
  listConversations(page?: number): Promise<PaginatedConversations>
  /** Get messages for a conversation (paginated). */
  getMessages(conversationId: string, page?: number): Promise<PaginatedMessages>
  /** Send a message to a conversation. */
  sendMessage(conversationId: string, content: string): Promise<Message>
  /** Leave a conversation (removes the current user from participants). */
  leaveConversation(conversationId: string): Promise<void>
  /** Get total unread count across all conversations for the current user. */
  getUnreadTotal(): Promise<{ total: number }>
  /** Relay a video-call signal to the other participant of a two-person conversation. */
  sendCallSignal(conversationId: string, signal: CallSignalRequest): Promise<void>

  // --- MCP Token methods ---
  /** List the current user's MCP tokens. */
  listMcpTokens(): Promise<McpTokenInfo[]>
  /** Create a new MCP token. */
  createMcpToken(name: string, expiryDays: number): Promise<McpTokenCreateResult>
  /** Revoke an MCP token by ID. */
  revokeMcpToken(tokenId: string): Promise<void>
  /** Delete all revoked and expired MCP tokens of the current user. Returns how many were removed. */
  purgeInvalidMcpTokens(): Promise<{ removed: number }>
  /** Delete one revoked or expired MCP token. */
  removeMcpToken(tokenId: string): Promise<void>

  // --- Graph methods ---
  /** Get the full knowledge graph for a vault (optionally including tags/properties). */
  getGraph(vaultId: string, options?: GraphQueryOptions): Promise<GraphData>
  /** Get backlinks for a specific file in a vault. */
  getBacklinks(vaultId: string, filePath: string): Promise<BacklinksResponse>
  /** Get a page of activity-timeline events for a vault (newest first). */
  getActivity(vaultId: string, params?: ActivityQueryParams): Promise<ActivityPage>
  /** Get the number of activity events per calendar day (browser time zone), oldest day first. */
  getActivityDaily(vaultId: string, from?: string): Promise<ActivityDayCount[]>
  /** Get all tags for a vault with occurrence counts and file lists. */
  getVaultTags(vaultId: string): Promise<VaultTagsResponse>
  /** Renames a tag (and the tags nested under it) in every note of the vault. Names are given without `#`. */
  renameVaultTag(vaultId: string, from: string, to: string): Promise<TagRenameResponse>
  /** Get the full alias→path list for a vault (frontmatter `aliases`). */
  getVaultAliases(vaultId: string): Promise<VaultAliasesResponse>
  /** Get aggregated graph metadata (tag counts, property key counts). */
  getGraphMeta(vaultId: string): Promise<GraphMeta>

  // --- Bases methods ---
  /** Run a Bases query (filter/sort/columns) against a vault's metadata index. */
  queryBase(vaultId: string, spec: BaseQuerySpecWire): Promise<BaseQueryResultWire>

  // --- Property type methods ---
  /** Get the property type registry for a vault. */
  getPropertyTypes(vaultId: string): Promise<PropertyTypeRegistry>
  /** Set (upsert) a single property key's type in the vault's type registry. */
  setPropertyType(vaultId: string, key: string, type: PropertyType): Promise<PropertyTypeRegistry>

  // --- Plugin methods ---
  /** List all installed plugins for a vault. */
  listPlugins(vaultId: string): Promise<{ plugins: PluginManifest[] }>
  /** Upload/install a plugin (ZIP file). */
  uploadPlugin(vaultId: string, file: File): Promise<PluginInstallResult>
  /** Get a specific plugin's manifest. */
  getPlugin(vaultId: string, pluginId: string): Promise<PluginManifest>
  /** Delete/uninstall a plugin. */
  deletePlugin(vaultId: string, pluginId: string): Promise<void>
  /** Load a plugin's JavaScript bundle. */
  loadBundle(vaultId: string, pluginId: string): Promise<string>
  /** Load a plugin's styles (returns null if none exist). */
  loadStyles(vaultId: string, pluginId: string): Promise<string | null>
  /** Load a plugin's settings. */
  loadSettings(vaultId: string, pluginId: string): Promise<unknown | null>
  /** Save a plugin's settings. */
  saveSettings(vaultId: string, pluginId: string, data: unknown): Promise<void>

  // --- Vault app.json (Obsidian's main vault settings) ---
  /** All fields of the vault's `.obsidian/app.json` (an empty object if the file does not exist). */
  getAppConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Change known keys of `.obsidian/app.json`; `null` removes a key. Needs write access. Returns the file's fields afterwards. */
  patchAppConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/appearance.json` (base theme, accent colour, font size and fonts). */
  getAppearanceConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Changes appearance.json; `null` removes a key. */
  patchAppearanceConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/graph.json` (force settings and display options of the graph view). */
  getGraphConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Changes graph.json; `null` removes a key. */
  patchGraphConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/bookmarks.json`. */
  getBookmarksConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Replaces the bookmark list of the vault's bookmarks.json (`{ items }`). */
  patchBookmarksConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/hotkeys.json` (command ID → bindings). */
  getHotkeysConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Sets (list), unbinds (empty list) or removes (`null`) single commands of the vault's hotkeys.json. */
  patchHotkeysConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/page-preview.json` (hover source id → require Ctrl). */
  getPagePreviewConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Sets (boolean) or removes (`null`) single hover sources of the vault's page-preview.json. */
  patchPagePreviewConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/command-palette.json` (`pinned`: IDs of the pinned commands). */
  getCommandPaletteConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Replaces the pinned commands of the vault's command-palette.json. */
  patchCommandPaletteConfig(vaultId: string, patch: { pinned: string[] }): Promise<Record<string, unknown>>
  /** The file explorer's sort order from the vault's `.obsidian/workspace.json` (`{ sortOrder }`, empty if none is stored). */
  getExplorerSortConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Stores the file explorer's sort order in the vault's `.obsidian/workspace.json`. */
  patchExplorerSortConfig(vaultId: string, patch: { sortOrder: string }): Promise<Record<string, unknown>>
  /** The vault's `.obsidian/workspaces.json` (`{ workspaces: { name: layout }, active }`). */
  getWorkspacesConfig(vaultId: string): Promise<Record<string, unknown>>
  /** Sets (layout) or deletes (`null`) single layouts of the vault's workspaces.json and sets `active`. */
  patchWorkspacesConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>

  // --- Vault Keychain ---
  /** List the keychain entry IDs of a vault (NOT the values). */
  listKeychainSecrets(vaultId: string): Promise<string[]>
  /** Get a decrypted keychain value; null if the entry does not exist. Needs write access to the vault. */
  getKeychainSecret(vaultId: string, secretId: string): Promise<string | null>
  /** Create or replace a keychain entry. */
  setKeychainSecret(vaultId: string, secretId: string, value: string): Promise<void>
  /** Delete a keychain entry. */
  deleteKeychainSecret(vaultId: string, secretId: string): Promise<void>

  /** Load the plugin registry for a vault. */
  loadRegistry(vaultId: string): Promise<PluginRegistryData>
  /** Save the plugin registry for a vault. */
  saveRegistry(vaultId: string, registry: PluginRegistryData): Promise<void>

  // --- CSS Snippet methods ---
  /** List all CSS snippets for a vault. */
  listSnippets(vaultId: string): Promise<{ snippets: SnippetMeta[] }>
  /** Create a new snippet (upload or empty). Rejects with 409 if the filename already exists. */
  createSnippet(vaultId: string, filename: string, content: string): Promise<SnippetMeta>
  /** Load a snippet's CSS content. */
  loadSnippetContent(vaultId: string, snippetId: string): Promise<string>
  /** Save (overwrite) a snippet's CSS content. */
  saveSnippetContent(vaultId: string, snippetId: string, content: string): Promise<void>
  /** Delete a snippet. */
  deleteSnippet(vaultId: string, snippetId: string): Promise<void>
  /** Load the snippet activation registry for a vault. */
  loadSnippetRegistry(vaultId: string): Promise<SnippetRegistryData>
  /** Save the snippet activation registry for a vault. */
  saveSnippetRegistry(vaultId: string, registry: SnippetRegistryData): Promise<void>

  // --- Obsidian Theme methods (themes live in the vault's .obsidian/ folder) ---
  /** List the vault's themes together with the active theme id (null = Slatebase default). */
  listThemes(vaultId: string): Promise<{ themes: ThemeMeta[]; activeThemeId: string | null }>
  /** Id of the vault's active theme (null = Slatebase default). Cheaper than listing every theme. */
  getActiveTheme(vaultId: string): Promise<string | null>
  /** Load a theme's CSS and metadata. Rejects with code `THEME_NOT_FOUND` if it does not exist. */
  loadTheme(vaultId: string, themeId: string): Promise<{ css: string; meta: ThemeMeta }>
  /** Create or overwrite a theme (import). */
  saveTheme(vaultId: string, themeId: string, css: string, manifest?: Partial<ThemeManifest>): Promise<ThemeMeta>
  /** Delete a theme folder; resets the selection if it was active. */
  deleteTheme(vaultId: string, themeId: string): Promise<void>
  /** Select the vault's theme (null = Slatebase default). Applies to everyone who opens the vault. */
  setActiveTheme(vaultId: string, themeId: string | null): Promise<void>

  // --- Community theme store (catalog from GitHub, served by the backend) ---
  /** The community theme catalog. Rejects when GitHub is unreachable and no earlier list is known. */
  listStoreThemes(): Promise<CommunityThemeCatalog>
  /** Download a catalog theme into the vault. Rejects with code `THEME_ALREADY_INSTALLED` unless `replace` is set. */
  installStoreTheme(vaultId: string, repo: string, options?: InstallStoreThemeOptions): Promise<ThemeMeta>
  /** Compare the vault's installed themes with the catalog. */
  checkStoreThemeUpdates(vaultId: string): Promise<ThemeUpdateCheck>

  // --- Public share links (read-only links for people without an account) ---
  /** Create a link for a note. The token in the result is shown only once. */
  createPublicShare(vaultId: string, input: CreatePublicShareInput): Promise<CreatedPublicShare>
  /** Links of a vault (writers only). */
  listPublicShares(vaultId: string): Promise<PublicShareSummary[]>
  /** The caller's own links across all vaults. */
  listMyPublicShares(): Promise<PublicShareSummary[]>
  /** What a link for this note would include (embedded notes and files). */
  previewPublicShare(vaultId: string, path: string): Promise<EmbedPreviewEntry[]>
  /** Change expiry and/or password; `null` removes the value. */
  updatePublicShare(vaultId: string, id: string, input: UpdatePublicShareInput): Promise<PublicShareSummary>
  /** Give a link a new URL, keeping its password and expiry. The token in the result is shown only once. */
  regeneratePublicShare(vaultId: string, id: string): Promise<CreatedPublicShare>
  /** Revoke a link of a vault. */
  revokePublicShare(vaultId: string, id: string): Promise<void>
  /** Revoke one of the caller's own links without needing access to its vault. */
  revokeMyPublicShare(id: string): Promise<void>

  // --- Git-Sync methods ---
  /** Load a vault's git-sync branch + remotes (no credentials). */
  getGitSyncData(vaultId: string): Promise<GitSyncVaultInfo>
  /** Update the shared local branch used by all of a vault's remotes. */
  setGitSyncBranch(vaultId: string, branch: string): Promise<{ branch: string }>
  /** Generate a fresh ed25519 keypair server-side. Not persisted — submit the returned privateKey via create/update. */
  generateGitSyncSshKey(vaultId: string): Promise<GeneratedSshKeyPair>
  /** Create a new git-sync remote. */
  createGitSyncRemote(vaultId: string, input: CreateGitSyncRemoteInput): Promise<GitSyncRemoteInfo>
  /** Update an existing git-sync remote. */
  updateGitSyncRemote(vaultId: string, remoteId: string, input: UpdateGitSyncRemoteInput): Promise<GitSyncRemoteInfo>
  /** Delete a git-sync remote. */
  deleteGitSyncRemote(vaultId: string, remoteId: string): Promise<void>
  /** Manually trigger a sync run for one remote. */
  triggerGitSyncNow(vaultId: string, remoteId: string): Promise<GitSyncRunOutcome>
  /** Load the last-run status for one remote. */
  getGitSyncStatus(vaultId: string, remoteId: string): Promise<GitSyncRemoteStatusInfo>

  // --- Mail-Import methods ---
  /** List the user's mail-import accounts (no passwords). Accounts are per user; each names a target vault. */
  listMailImportConfigs(): Promise<{ configs: MailImportConfigInfo[] }>
  /** Create a new mail-import config. */
  createMailImportConfig(input: CreateMailImportConfigInput): Promise<MailImportConfigInfo>
  /** Update an existing mail-import config. */
  updateMailImportConfig(configId: string, input: UpdateMailImportConfigInput): Promise<MailImportConfigInfo>
  /** Delete a mail-import config. */
  deleteMailImportConfig(configId: string): Promise<void>
  /** List the account's real IMAP mailbox folder tree, to pick an exact path instead of guessing it. */
  getMailImportMailboxTree(configId: string): Promise<{ tree: MailboxTreeNode[] }>
  /** Manually trigger an import run for one config. */
  triggerMailImportNow(configId: string): Promise<MailImportRunOutcome>
  /** Load the last-run status for one config. */
  getMailImportStatus(configId: string): Promise<MailImportRunStatusInfo>
  /** One page of a mail folder, newest first. Read-only: never marks a mail as read. */
  listMailMessages(configId: string, folder: string, options?: { before?: number | undefined; query?: string | undefined; signal?: AbortSignal | undefined }): Promise<MailListPageInfo>
  /** One mail's content. Read-only. */
  getMailMessage(configId: string, folder: string, uid: number, signal?: AbortSignal): Promise<MailDetailInfo>
  /** Downloads one attachment of a mail. */
  downloadMailAttachment(configId: string, folder: string, uid: number, index: number): Promise<Blob>
  /** The user's own mail OAuth apps (client id, secret set?) and the redirect URI to register. */
  getMailOAuthApps(): Promise<OAuthAppsInfo<MailOAuthProviderId>>
  /** Sets a provider's client id (and secret, when given) for the vault. An empty client id removes the app. Owner only. */
  setMailOAuthApp(provider: MailOAuthProviderId, clientId: string, clientSecret?: string): Promise<OAuthAppsInfo<MailOAuthProviderId>>
  /** Starts a provider sign-in; the browser then goes to the returned URL. */
  startMailOAuth(provider: MailOAuthProviderId, vaultId: string, reauthConfigId?: string): Promise<{ authUrl: string }>
  /** Finishes a sign-in with the code the provider sent back. */
  completeMailOAuth(state: string, code: string): Promise<{ config: MailImportConfigInfo }>
  /** Connected calendar accounts of the signed-in user. */
  listCalendarAccounts(): Promise<{ accounts: CalendarAccountInfo[] }>
  /** Disconnects a calendar account. */
  deleteCalendarAccount(accountId: string): Promise<void>
  /** Calendars of all accounts, plus the accounts that could not be read. */
  listCalendars(signal?: AbortSignal): Promise<{ calendars: CalendarInfo[]; errors: CalendarPartialErrorInfo[] }>
  /** Events of the given calendars in `[from, to)`. */
  listCalendarEvents(query: { from: string; to: string; calendars: { accountId: string; calendarId: string }[] }, signal?: AbortSignal): Promise<{ events: CalendarEventInfo[]; errors: CalendarPartialErrorInfo[] }>
  /** The user's own calendar OAuth app (client id, secret set?) and the redirect URI to register. */
  getCalendarOAuthApps(): Promise<OAuthAppsInfo<CalendarProviderId>>
  /** Sets the provider's client id (and secret, when given) for the vault. An empty client id removes the app. Owner only. */
  setCalendarOAuthApp(provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<OAuthAppsInfo<CalendarProviderId>>
  /** Starts a calendar sign-in; the browser then goes to the returned URL. */
  startCalendarOAuth(provider: CalendarProviderId, reauthAccountId?: string): Promise<{ authUrl: string }>
  /** Finishes a calendar sign-in with the code the provider sent back. */
  completeCalendarOAuth(state: string, code: string): Promise<{ account: CalendarAccountInfo }>
  /** Imports chosen mails of one folder as notes. */
  importMailMessages(configId: string, folder: string, uids: number[], options: { markSeen: boolean; force: boolean }): Promise<{ results: MailImportItemResultInfo[] }>

  // --- Plugin Store methods ---
  /** Get community plugin list from store. */
  getStorePlugins(): Promise<{ plugins: CommunityPluginEntry[]; cachedAt: string; total: number }>
  /** Install a plugin from the community store. */
  installFromStore(vaultId: string, pluginId: string, repo: string): Promise<PluginInstallResult>
  /** Check for updates for installed plugins. */
  checkPluginUpdates(vaultId: string): Promise<UpdateCheckResult>
  /** Update a single plugin to latest version. */
  updatePlugin(vaultId: string, pluginId: string): Promise<PluginInstallResult>
  /** Update all plugins with available updates. */
  updateAllPlugins(vaultId: string): Promise<BulkUpdateResult>
  /** Fetch a plugin's README.md from GitHub (via proxy). */
  getPluginReadme(repo: string): Promise<string>
  /** Get release stats (downloads, last updated) for all plugins. */
  getPluginStats(): Promise<PluginStatsResponse>

  // --- Feature Toggle methods ---
  /** Load features visible to the current user (name + enabled). */
  loadFeatures(): Promise<FeatureTogglePublicInfo[]>
  /** Load all features with admin details (name, enabled, type, description). */
  loadAdminFeatures(): Promise<FeatureToggleState[]>
  /** Toggle a feature's enabled state (admin only). */
  toggleAdminFeature(name: string, enabled: boolean): Promise<FeatureToggleUpdateResult>

  // --- Search methods ---
  /** Search text files within a single vault. */
  searchVault(vaultId: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown>
  /** Search text files across multiple vaults. */
  searchMultiVault(params: Record<string, string>, signal?: AbortSignal): Promise<unknown>
  /** Replace text occurrences within a vault. */
  replaceInVault(vaultId: string, body: object): Promise<unknown>

  // --- Statistics methods ---
  /** Get aggregated statistics for a vault (file count, folder count, total size). */
  getVaultStatistics(vaultId: string): Promise<{ fileCount: number; folderCount: number; totalSizeBytes: number; formattedSize: string }>

  // --- Upload methods ---
  /** Upload files to a vault directory. Returns uploaded file info. */
  uploadFiles(vaultId: string, files: File[], targetDir: string): Promise<{ uploaded: Array<{ fileName: string; path: string }> }>
  /** Upload a single image from clipboard paste. Uses paste mode (10 MB limit, auto-generated filename). */
  uploadImagePaste(vaultId: string, file: File, targetDir: string): Promise<{ uploaded: Array<{ fileName: string; path: string }> }>

  // --- Voice transcription ---
  /** Transcribe a recorded audio blob to text via the self-hosted Whisper backend. */
  transcribe(vaultId: string, audio: Blob, options?: TranscribeOptions): Promise<TranscriptionResult>

  // --- Template methods ---
  /** List available templates for a vault. */
  listTemplates(vaultId: string): Promise<{ templates: Array<{ name: string; path: string }> }>
  /** Create a new file from a template. */
  createFromTemplate(vaultId: string, templateName: string, targetDir: string, fileName: string): Promise<{ path: string; content: string }>

  // --- Trash methods ---
  /** List all trash entries for a vault (sorted by deletion date descending). */
  listTrash(vaultId: string): Promise<{ entries: TrashEntryInfo[] }>
  /** Restore a trash entry to its original path. */
  restoreTrash(vaultId: string, entryId: string): Promise<{ restoredPath: string }>
  /** Permanently delete a trash entry. */
  deleteTrash(vaultId: string, entryId: string): Promise<void>

  // --- File Version methods ---
  /** List all stored versions for a file. */
  listVersions(vaultId: string, filePath: string): Promise<{ versions: Array<{ timestamp: string; sizeBytes: number }> }>
  /** Get the content of a specific file version. */
  getVersionContent(vaultId: string, filePath: string, timestamp: string): Promise<{ content: string }>
  /** Restore a file to a specific version. */
  restoreVersion(vaultId: string, filePath: string, timestamp: string): Promise<void>

  // --- Server Version methods ---
  getVersion(): Promise<{ version: string }>

  // --- Preferences methods ---
  /** Get the current user's recent files list. */
  getRecentFiles(): Promise<{ entries: RecentFileEntry[] }>
  /** Save the current user's recent files list. */
  saveRecentFiles(entries: RecentFileEntry[]): Promise<{ entries: RecentFileEntry[] }>
  /** Get the current user's favorites. */
  getFavorites(): Promise<{ entries: FavoriteEntry[] }>
  /** Save the current user's favorites. */
  saveFavorites(entries: FavoriteEntry[]): Promise<{ entries: FavoriteEntry[] }>

  // --- UI / per-vault settings methods ---
  /** Get the current user's account-wide UI settings. */
  getUiSettings(): Promise<{ settings: UserUiSettings }>
  /** Merge a partial change into the current user's UI settings. */
  saveUiSettings(patch: UserUiSettingsPatch): Promise<{ settings: UserUiSettings }>
  /** Get the current user's settings for one vault. */
  getVaultSettings(vaultId: string): Promise<{ settings: UserVaultSettings }>
  /** Merge a partial change into the current user's settings for one vault. */
  saveVaultSettings(vaultId: string, patch: UserVaultSettingsPatch): Promise<{ settings: UserVaultSettings }>

  // --- WhatsApp methods ---
  /** WhatsApp settings of the signed-in user. */
  getWhatsAppConfig(): Promise<WhatsAppConfigInfo>
  /** Change WhatsApp settings (also the target vault, an own one); returns the new settings. */
  saveWhatsAppConfig(patch: Partial<WhatsAppConfigInfo>): Promise<WhatsAppConfigInfo>
  /** State of the link; carries the pairing code while the phone is being linked. */
  getWhatsAppStatus(): Promise<WhatsAppStatusInfo>
  /** Starts the link; a phone that is not linked yet gets a pairing code. */
  connectWhatsApp(): Promise<WhatsAppStatusInfo>
  /** Closes the connection and keeps the login. */
  disconnectWhatsApp(): Promise<WhatsAppStatusInfo>
  /** Unlinks the phone and removes the login and the stored chats. */
  logoutWhatsApp(): Promise<WhatsAppStatusInfo>
  /** Unlinks the phone, removes everything stored of the link and puts the WhatsApp settings back to their defaults. */
  resetWhatsApp(): Promise<WhatsAppStatusInfo>
  /** Whether a person is online and when they were last seen; `null` for a group or while nothing is known. */
  getWhatsAppPresence(chatId: string): Promise<WhatsAppPresenceInfo | null>
  /** Name, number and "about" text of a chat's contact. */
  getWhatsAppContact(chatId: string): Promise<WhatsAppContactInfoData>
  /** The stored chats, newest first. */
  listWhatsAppChats(): Promise<WhatsAppChatInfo[]>
  /** A page of one chat's messages, oldest first; `before` pages back (epoch seconds). */
  getWhatsAppMessages(chatId: string, limit: number, before?: number): Promise<WhatsAppMessagePageInfo>
  /** Writes new messages into notes of the target vault; with `chatId` only that chat. */
  importWhatsApp(chatId?: string, messageIds?: string[]): Promise<WhatsAppImportResultInfo>
  /** The stored medium of a message (needs the session, so no plain link). */
  fetchWhatsAppMedia(chatId: string, messageId: string): Promise<Blob>
  /** The small preview picture (JPEG) of an image or video message; works without the medium itself. */
  fetchWhatsAppThumb(chatId: string, messageId: string): Promise<Blob>
  /** Profile picture of a chat (JPEG), or `null` when it has none or cannot be fetched now. */
  fetchWhatsAppAvatar(chatId: string): Promise<Blob | null>
  /** Marks a chat read in Slatebase (WhatsApp is not told). */
  markWhatsAppChatRead(chatId: string): Promise<void>
  /** Sends a text into a stored chat, as an answer to `replyTo` when given; needs an open connection. */
  sendWhatsAppMessage(chatId: string, text: string, replyTo?: string): Promise<void>
  /** Reacts to a message with one emoji; the empty text takes the reaction back. */
  reactToWhatsAppMessage(chatId: string, messageId: string, emoji: string): Promise<void>
  /** Deletes a message: `me` in Slatebase only, `everyone` on WhatsApp too (own messages, limited time). */
  deleteWhatsAppMessage(chatId: string, messageId: string, scope: 'me' | 'everyone'): Promise<void>
  /** Sends a file (with an optional caption) into a stored chat; needs an open connection. */
  sendWhatsAppFile(chatId: string, file: File, caption: string, replyTo?: string): Promise<void>
  /** Fetches the medium of an older message now; needs an open connection. */
  loadWhatsAppMedia(chatId: string, messageId: string): Promise<{ mime: string; size: number }>
  /** Asks the phone again for older messages so their previews can be stored; answers at once, the run goes on. */
  reloadWhatsAppPreviews(chatId: string): Promise<WhatsAppPreviewReloadInfo>
  /** Where the preview reload of a chat stands. */
  getWhatsAppPreviewReload(chatId: string): Promise<WhatsAppPreviewReloadInfo>

  // --- OwnTracks methods ---
  /** OwnTracks settings of the signed-in user. */
  getOwnTracksConfig(): Promise<OwnTracksConfigInfo>
  /** Change OwnTracks settings (also the target vault, an own one); returns the new settings. */
  saveOwnTracksConfig(patch: Partial<Omit<OwnTracksConfigInfo, 'tokenSet' | 'feedId'>>): Promise<OwnTracksConfigInfo>
  /** Make a new token; the old one stops working. The token is readable only in this answer. */
  createOwnTracksToken(): Promise<string>
  /** Remove the token; receiving stops. */
  removeOwnTracksToken(): Promise<void>
  /** Status of the OwnTracks feed. */
  getOwnTracksStatus(): Promise<OwnTracksStatusInfo>
  /** The latest requests of the OwnTracks feed with raw body and result, newest first (owner). */
  getOwnTracksRecent(): Promise<OwnTracksRecentInfo[]>
  /** The places OwnTracks knows by name (owner). */
  getOwnTracksPlaces(): Promise<OwnTracksPlaceInfo[]>
  /** Add a place (owner). */
  addOwnTracksPlace(place: Omit<OwnTracksPlaceInfo, 'id'>): Promise<OwnTracksPlaceInfo>
  /** Change a place (owner). */
  updateOwnTracksPlace(id: string, place: Omit<OwnTracksPlaceInfo, 'id'>): Promise<OwnTracksPlaceInfo>
  /** Remove a place (owner). */
  removeOwnTracksPlace(id: string): Promise<void>
  /** Spots of all days that no known place covers yet (owner). */
  getOwnTracksSpots(): Promise<OwnTracksSpotInfo[]>
  /** Names the name service offers near a spot; `query` narrows them (owner). */
  lookupOwnTracksPlaces(lat: number, lon: number, query?: string): Promise<OwnTracksSuggestionInfo[]>
  /** Start writing every day again from the raw points; returns how many days (owner). */
  rewriteOwnTracksDays(): Promise<{ total: number }>

  // --- Timeline methods ---
  /** Timeline settings of the signed-in user. */
  getTimelineConfig(): Promise<TimelineConfigInfo>
  /** Change timeline settings (owner); returns the new settings. */
  saveTimelineConfig(patch: Partial<Omit<TimelineConfigInfo, 'googleKeySet'>>): Promise<TimelineConfigInfo>
  /** Check a Google Places key and store it encrypted (owner). */
  saveTimelineGoogleKey(key: string): Promise<TimelineConfigInfo>
  /** Remove the stored Google Places key (owner). */
  removeTimelineGoogleKey(): Promise<TimelineConfigInfo>
  /** Progress of naming places. */
  getTimelineNaming(): Promise<TimelineNamingStatus>
  /** Start naming the unnamed places in the background. */
  startTimelineNaming(): Promise<TimelineNamingStatus>
  /** Dates that have a timeline file, oldest first. */
  listTimelineDays(): Promise<string[]>
  /** One day of the timeline as rows. */
  getTimelineDay(date: string): Promise<TimelineDayInfo>
  /** Change one row. Refused with a conflict if the day changed since `etag`. */
  patchTimelineEntry(date: string, key: string, patch: TimelineEntryPatchInfo, etag: string): Promise<TimelineDayInfo>
  /** Delete one row; an import does not bring it back. */
  deleteTimelineEntry(date: string, key: string, etag: string): Promise<TimelineDayInfo>
  /** Add a row typed by hand. */
  addTimelineEntry(date: string, entry: TimelineNewEntryInfo, etag: string): Promise<TimelineDayInfo>
  /** Places near a point (needs a place-name service). */
  searchTimelinePlaces(point: TimelinePointInfo, query?: string): Promise<TimelinePlaceChoiceInfo[]>
  /** Upload a Google Maps `Timeline.json`; writes or merges one markdown file per day. */
  importTimeline(file: File): Promise<TimelineImportResultInfo>

  // --- Spellcheck dictionary methods ---
  /** Get the vault's personal spellcheck word list. */
  getSpellcheckWords(vaultId: string): Promise<{ words: string[] }>
  /** Add words to the vault's personal spellcheck word list; returns the full list. */
  addSpellcheckWords(vaultId: string, words: string[]): Promise<{ words: string[] }>
  /** Remove a word from the vault's personal spellcheck word list; returns the full list. */
  removeSpellcheckWord(vaultId: string, word: string): Promise<{ words: string[] }>

  // --- Vault Config methods ---
  /** Get the configuration for a vault. */
  getVaultConfig(vaultId: string): Promise<VaultConfig>
  /** Update the configuration for a vault (owner only). */
  saveVaultConfig(vaultId: string, config: Partial<VaultConfig>): Promise<VaultConfig>

  // --- Welcome Vault methods ---
  /** Creates a welcome vault for the current user. */
  createWelcomeVault(): Promise<WelcomeVaultResult>
}

/**
 * Parses a non-2xx response body as an ApiError and throws it as an AppError.
 */
async function handleErrorResponse(response: Response): Promise<never> {
  let error: AppError
  try {
    const body = await response.json() as { code?: unknown; message?: unknown } | null
    // A JSON body without the API error shape (a proxy's `{"error": ...}`, a bare string) must not
    // become `{ code: undefined, message: undefined }`: the caller would show nothing at all.
    error = {
      code: typeof body?.code === 'string' ? body.code : 'INTERNAL_ERROR',
      message: typeof body?.message === 'string' ? body.message : `Request failed with status ${response.status}`,
    }
  } catch {
    error = { code: 'INTERNAL_ERROR', message: `Request failed with status ${response.status}` }
  }
  throw error
}

/**
 * `fetch` that turns a network failure into an {@link AppError} carrying the reason, instead of a bare
 * `TypeError: Failed to fetch` that callers cannot tell from a programming error. An abort passes through
 * unchanged: callers that cancel a request recognise it by its `AbortError`.
 */
async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (err) {
    if (init?.signal?.aborted || (err as { name?: unknown } | null)?.name === 'AbortError') throw err
    const message = (err as { message?: unknown } | null)?.message
    const reason = typeof message === 'string' && message ? message : 'unknown reason'
    const error: AppError = { code: 'NETWORK_ERROR', message: `Network request failed: ${reason}` }
    throw error
  }
}

/**
 * Parses a response body as JSON. A 2xx answer that is not JSON (an HTML page from a proxy or the SPA
 * fallback when the route is missing) throws an {@link AppError} that names the status, not a bare `SyntaxError`.
 */
function parseJsonBody<T>(text: string, status: number): T {
  try {
    return JSON.parse(text) as T
  } catch {
    const error: AppError = { code: 'INVALID_RESPONSE', message: `Server answered with status ${status}, but the body is not valid JSON` }
    throw error
  }
}

/** HTTP methods that require a CSRF token. */
const CSRF_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])

/**
 * Identifies this browser tab for the lifetime of the page. Sent as
 * `X-Client-Id` on every request and echoed back on `preferences:change`
 * events, so the tab that made a change ignores its own notification instead
 * of re-fetching what it just sent.
 */
export const CLIENT_ID: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/**
 * Concrete implementation of IApiClient using the Fetch API.
 * Uses relative URLs — the Vite dev proxy forwards /api to the backend.
 *
 * The session itself authenticates via an HttpOnly cookie the browser
 * attaches automatically; this client only manages the X-CSRF-Token header
 * on state-changing requests (POST, PUT, DELETE). Calls onSessionExpired
 * callback when a 401 response is received.
 */
/**
 * Drops the first segment of a picked folder's relative path, so the folder's contents land in the
 * target and the folder itself is not recreated. `webkitRelativePath` always starts with the folder name.
 */
export function stripPickedFolderName(relativePath: string): string {
  const slash = relativePath.indexOf('/')
  return slash === -1 ? relativePath : relativePath.slice(slash + 1)
}

export class ApiClient implements IApiClient {
  private csrfToken: string | null = null
  private onSessionExpired: (() => void) | null = null
  /** In-flight session probe shared by concurrent auth failures. See handleAuthFailure(). */
  private authFailureProbe: Promise<SessionProbe> | null = null
  /** In-flight CSRF re-fetch shared by concurrent failures. See restoreCsrfToken(). */
  private csrfRestore: Promise<void> | null = null

  /** Set the CSRF token for state-changing requests. */
  setCsrfToken(csrfToken: string | null): void {
    this.csrfToken = csrfToken
  }

  /** Get the current CSRF token. */
  getCsrfToken(): string | null {
    return this.csrfToken
  }

  /** Set callback invoked when a 401 response is received. */
  setOnSessionExpired(callback: (() => void) | null): void {
    this.onSessionExpired = callback
  }

  // --- Vault methods ---

  async fetchVaults(): Promise<VaultInfo[]> {
    return this.request<VaultInfo[]>('GET', '/api/v1/vaults')
  }

  async fetchAllVaults(): Promise<VaultInfo[]> {
    return this.request<VaultInfo[]>('GET', '/api/v1/vaults?all=true')
  }

  async fetchVaultTree(vaultId: string): Promise<DirectoryTree> {
    return this.request<DirectoryTree>('GET', `/api/v1/vaults/${vaultId}/tree`)
  }

  async fetchFileContent(vaultId: string, filePath: string): Promise<FileContent> {
    const encodedPath = encodeURIComponent(filePath)
    return this.request<FileContent>('GET', `/api/v1/vaults/${vaultId}/files?path=${encodedPath}`)
  }

  async fetchEntry(vaultId: string, entryPath: string): Promise<VaultEntry> {
    return this.request<VaultEntry>('GET', `/api/v1/vaults/${vaultId}/entries?path=${encodeURIComponent(entryPath)}`)
  }

  async fetchMarkdownContents(vaultId: string): Promise<MarkdownContentsResult> {
    return this.request<MarkdownContentsResult>('GET', `/api/v1/vaults/${vaultId}/markdown-contents`)
  }

  async createVault(name: string): Promise<VaultInfo> {
    return this.request<VaultInfo>('POST', '/api/v1/vaults', { name })
  }

  async deleteVault(vaultId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}`)
  }

  async renameVault(vaultId: string, name: string): Promise<VaultInfo> {
    return this.request<VaultInfo>('PATCH', `/api/v1/vaults/${vaultId}`, { name })
  }

  async importFile(vaultId: string, file: File, onConflict: ImportConflictPolicy = 'fail', targetDir = ''): Promise<void> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('onConflict', onConflict)
    if (targetDir !== '') formData.append('targetDir', targetDir)
    await this.requestFormData('POST', `/api/v1/vaults/${vaultId}/import/file`, formData)
  }

  async importFolder(vaultId: string, files: FileList, onConflict: ImportConflictPolicy = 'fail', targetDir = ''): Promise<void> {
    const formData = new FormData()
    formData.append('onConflict', onConflict)
    if (targetDir !== '') formData.append('targetDir', targetDir)
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      if (!file) continue
      const relativePath = stripPickedFolderName(file.webkitRelativePath)
      // A picked repository brings its `.git` folder along. The server never accepts git metadata
      // (it is the Git-Sync working tree), so it is left out instead of failing the whole import.
      if (relativePath.split('/').some((segment) => segment === '.git')) continue
      formData.append('files', file)
      formData.append('relativePaths', relativePath)
    }
    await this.requestFormData('POST', `/api/v1/vaults/${vaultId}/import/folder`, formData)
  }

  async deleteContent(vaultId: string, path: string): Promise<void> {
    const encodedPath = encodeURIComponent(path)
    // Before the request: closing views must already know when they try to save.
    const undo = announceContentDelete(vaultId, path)
    try {
      await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/content?path=${encodedPath}`)
    } catch (err) {
      undo()
      throw err
    }
  }

  async saveFile(vaultId: string, filePath: string, content: string, ifMatch?: string, options?: SaveFileOptions): Promise<FileSaveResult> {
    const extraHeaders: Record<string, string> | undefined = ifMatch
      ? { 'If-Match': ifMatch }
      : options?.createOnly ? { 'If-None-Match': '*' } : undefined
    const body = {
      path: filePath,
      content,
      ...(options?.encoding ? { encoding: options.encoding } : {}),
      ...(options?.mtime !== undefined ? { mtime: options.mtime } : {}),
    }
    return this.request<FileSaveResult>('PUT', `/api/v1/vaults/${vaultId}/files`, body, extraHeaders)
  }

  /** Moves a file or folder within a vault. */
  async moveContent(vaultId: string, sourcePath: string, destinationPath: string): Promise<{ newPath: string }> {
    return this.request<{ newPath: string }>('PUT', `/api/v1/vaults/${vaultId}/move`, { sourcePath, destinationPath })
  }

  /** Renames a file or folder within a vault. */
  async renameContent(vaultId: string, path: string, newName: string): Promise<{ newPath: string }> {
    return this.request<{ newPath: string }>('PUT', `/api/v1/vaults/${vaultId}/rename`, { path, newName })
  }

  // --- Auth methods ---

  /**
   * Authenticate with username and password.
   * This request does NOT include the Authorization header (no token yet).
   */
  async login(username: string, password: string): Promise<LoginResponse> {
    const response = await apiFetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return parseJsonBody<LoginResponse>(await response.text(), response.status)
  }

  /** End the current session. */
  async logout(): Promise<void> {
    await this.request<void>('POST', '/api/v1/auth/logout')
  }

  /** Get all active sessions for the current user. */
  async getSessions(): Promise<SessionInfo[]> {
    return this.request<SessionInfo[]>('GET', '/api/v1/auth/sessions')
  }

  /** Invalidate a specific session by ID. */
  async invalidateSession(sessionId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/auth/sessions/${sessionId}`)
  }

  /** Invalidate all sessions except the current one. */
  async invalidateAllOtherSessions(): Promise<void> {
    await this.request<void>('DELETE', '/api/v1/auth/sessions')
  }

  /** Request a short-lived one-time ticket for SSE connections. */
  async getSseTicket(): Promise<{ ticket: string }> {
    return this.request<{ ticket: string }>('POST', '/api/v1/auth/sse-ticket')
  }

  /**
   * Resolves the current session from the HttpOnly cookie via
   * `GET /api/v1/auth/session`. Uses a raw fetch (like probeSession()) rather
   * than request()/handleResponse() — this call happens before any session is
   * known to exist, so there's nothing for handleAuthFailure()'s recovery
   * logic to react to, and a 401 here is the ordinary "not logged in" case,
   * not a session that just died.
   */
  async getSession(): Promise<SessionBootstrapResult> {
    try {
      const response = await apiFetch('/api/v1/auth/session', { method: 'GET' })
      if (response.status === 401) {
        return { status: 'dead' }
      }
      if (!response.ok) {
        return { status: 'unknown' }
      }
      const body = await response.json() as { user: PublicUserInfo; csrfToken: string; expiresAt: string }
      return { status: 'alive', ...body }
    } catch {
      return { status: 'unknown' }
    }
  }

  /** Get the current user's profile. */
  async getProfile(): Promise<PublicUserInfo> {
    return this.request<PublicUserInfo>('GET', '/api/v1/users/me')
  }

  /** Update the current user's profile. */
  async updateProfile(data: UpdateProfileData): Promise<PublicUserInfo> {
    return this.request<PublicUserInfo>('PUT', '/api/v1/users/me', data)
  }

  /** Change the current user's password. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request<void>('PUT', '/api/v1/users/me/password', { currentPassword, newPassword })
  }

  /** Delete the current user's account (requires password confirmation). */
  async deleteSelf(password: string): Promise<void> {
    await this.request<void>('DELETE', '/api/v1/users/me', { password })
  }

  // --- User search ---

  /** Search users by username prefix. */
  async searchUsers(query: string): Promise<UserSearchResult[]> {
    const encoded = encodeURIComponent(query)
    return this.request<UserSearchResult[]>('GET', `/api/v1/users/search?q=${encoded}`)
  }

  // --- Chat methods ---

  /** Create a new conversation with the given participant user IDs. */
  async createConversation(participantIds: string[]): Promise<Conversation> {
    return this.request<Conversation>('POST', '/api/v1/chat/conversations', { participants: participantIds })
  }

  /** List the current user's conversations (paginated). */
  async listConversations(page?: number): Promise<PaginatedConversations> {
    const query = page !== undefined ? `?page=${page}` : ''
    return this.request<PaginatedConversations>('GET', `/api/v1/chat/conversations${query}`)
  }

  /** Get messages for a conversation (paginated). */
  async getMessages(conversationId: string, page?: number): Promise<PaginatedMessages> {
    const query = page !== undefined ? `?page=${page}` : ''
    return this.request<PaginatedMessages>('GET', `/api/v1/chat/conversations/${conversationId}/messages${query}`)
  }

  /** Send a message to a conversation. */
  async sendMessage(conversationId: string, content: string): Promise<Message> {
    return this.request<Message>('POST', `/api/v1/chat/conversations/${conversationId}/messages`, { content })
  }

  /** Leave a conversation (removes the current user from participants). */
  async leaveConversation(conversationId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/chat/conversations/${conversationId}/participants/me`)
  }

  /** Get total unread count across all conversations for the current user. */
  async getUnreadTotal(): Promise<{ total: number }> {
    return this.request<{ total: number }>('GET', '/api/v1/chat/unread/total')
  }

  /** Relay a video-call signal to the other participant of a two-person conversation. */
  async sendCallSignal(conversationId: string, signal: CallSignalRequest): Promise<void> {
    await this.request<void>('POST', `/api/v1/chat/conversations/${conversationId}/call/signal`, signal)
  }

  // --- MCP Token methods ---

  /** List the current user's API tokens. */
  async listMcpTokens(): Promise<McpTokenInfo[]> {
    return this.request<McpTokenInfo[]>('GET', '/api/v1/mcp/tokens')
  }

  /** Create a new API token. */
  async createMcpToken(name: string, expiryDays: number): Promise<McpTokenCreateResult> {
    return this.request<McpTokenCreateResult>('POST', '/api/v1/mcp/tokens', { name, expiryDays })
  }

  /** Revoke an API token by ID. */
  async revokeMcpToken(tokenId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/mcp/tokens/${tokenId}`)
  }

  /** Delete all revoked and expired API tokens of the current user. */
  async purgeInvalidMcpTokens(): Promise<{ removed: number }> {
    return this.request<{ removed: number }>('DELETE', '/api/v1/mcp/tokens/invalid')
  }

  /** Delete one revoked or expired API token. */
  async removeMcpToken(tokenId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/mcp/tokens/${tokenId}/record`)
  }

  // --- Graph methods ---

  /** Get the full knowledge graph for a vault. */
  async getGraph(vaultId: string, options?: GraphQueryOptions): Promise<GraphData> {
    const params = new URLSearchParams()
    if (options?.includeTags) {
      params.set('includeTags', 'true')
    }
    if (options?.includeProperties && options.includeProperties.length > 0) {
      params.set('includeProperties', options.includeProperties.join(','))
    }
    const queryString = params.toString()
    const url = `/api/v1/vaults/${vaultId}/graph${queryString ? '?' + queryString : ''}`
    return this.request<GraphData>('GET', url)
  }

  /** Get backlinks for a specific file in a vault. */
  async getBacklinks(vaultId: string, filePath: string): Promise<BacklinksResponse> {
    const encodedPath = encodeURIComponent(filePath)
    return this.request<BacklinksResponse>('GET', `/api/v1/vaults/${vaultId}/backlinks?path=${encodedPath}`)
  }

  /** Get a page of activity-timeline events for a vault (newest first). */
  async getActivity(vaultId: string, params?: ActivityQueryParams): Promise<ActivityPage> {
    const search = new URLSearchParams()
    if (params?.types && params.types.length > 0) search.set('types', params.types.join(','))
    if (params?.from) search.set('from', params.from)
    if (params?.to) search.set('to', params.to)
    if (params?.cursor) search.set('cursor', params.cursor)
    if (params?.limit !== undefined) search.set('limit', String(params.limit))
    if (params?.pathPrefix) search.set('pathPrefix', params.pathPrefix)
    const qs = search.toString()
    return this.request<ActivityPage>('GET', `/api/v1/vaults/${vaultId}/activity${qs ? '?' + qs : ''}`)
  }

  /** Get the number of activity events per calendar day (browser time zone), oldest day first. */
  async getActivityDaily(vaultId: string, from?: string): Promise<ActivityDayCount[]> {
    const search = new URLSearchParams()
    if (from) search.set('from', from)
    search.set('timeZone', Intl.DateTimeFormat().resolvedOptions().timeZone)
    const body = await this.request<{ days: ActivityDayCount[] }>('GET', `/api/v1/vaults/${vaultId}/activity/daily?${search.toString()}`)
    return body.days
  }

  /** Get all tags for a vault with occurrence counts and file lists. */
  async getVaultTags(vaultId: string): Promise<VaultTagsResponse> {
    return this.request<VaultTagsResponse>('GET', `/api/v1/vaults/${vaultId}/tags`)
  }

  /** Rename a tag (and the tags nested under it) in every note of the vault. */
  async renameVaultTag(vaultId: string, from: string, to: string): Promise<TagRenameResponse> {
    return this.request<TagRenameResponse>('POST', `/api/v1/vaults/${vaultId}/tags/rename`, { from, to })
  }

  /** Get the full alias→path list for a vault (frontmatter `aliases`). */
  async getVaultAliases(vaultId: string): Promise<VaultAliasesResponse> {
    return this.request<VaultAliasesResponse>('GET', `/api/v1/vaults/${vaultId}/aliases`)
  }

  /** Get aggregated graph metadata (tag counts, property key counts). */
  async getGraphMeta(vaultId: string): Promise<GraphMeta> {
    return this.request<GraphMeta>('GET', `/api/v1/vaults/${vaultId}/graph/meta`)
  }

  /** Run a Bases query (filter/sort/columns) against a vault's metadata index. */
  async queryBase(vaultId: string, spec: BaseQuerySpecWire): Promise<BaseQueryResultWire> {
    return this.request<BaseQueryResultWire>('POST', `/api/v1/vaults/${vaultId}/bases/query`, spec)
  }

  // --- WhatsApp methods ---

  async getWhatsAppConfig(): Promise<WhatsAppConfigInfo> {
    return this.request<WhatsAppConfigInfo>('GET', '/api/v1/whatsapp/config')
  }

  async saveWhatsAppConfig(patch: Partial<WhatsAppConfigInfo>): Promise<WhatsAppConfigInfo> {
    return this.request<WhatsAppConfigInfo>('PUT', '/api/v1/whatsapp/config', patch)
  }

  async getWhatsAppStatus(): Promise<WhatsAppStatusInfo> {
    return this.request<WhatsAppStatusInfo>('GET', '/api/v1/whatsapp/status')
  }

  async connectWhatsApp(): Promise<WhatsAppStatusInfo> {
    return this.request<WhatsAppStatusInfo>('POST', '/api/v1/whatsapp/connect')
  }

  async disconnectWhatsApp(): Promise<WhatsAppStatusInfo> {
    return this.request<WhatsAppStatusInfo>('POST', '/api/v1/whatsapp/disconnect')
  }

  async logoutWhatsApp(): Promise<WhatsAppStatusInfo> {
    return this.request<WhatsAppStatusInfo>('POST', '/api/v1/whatsapp/logout')
  }

  async resetWhatsApp(): Promise<WhatsAppStatusInfo> {
    return this.request<WhatsAppStatusInfo>('POST', '/api/v1/whatsapp/reset')
  }

  async getWhatsAppPresence(chatId: string): Promise<WhatsAppPresenceInfo | null> {
    const answer = await this.request<{ presence: WhatsAppPresenceInfo | null }>('GET', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/presence`)
    return answer.presence
  }

  async getWhatsAppContact(chatId: string): Promise<WhatsAppContactInfoData> {
    return this.request<WhatsAppContactInfoData>('GET', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/contact`)
  }

  async listWhatsAppChats(): Promise<WhatsAppChatInfo[]> {
    return this.request<WhatsAppChatInfo[]>('GET', '/api/v1/whatsapp/chats')
  }

  async getWhatsAppMessages(chatId: string, limit: number, before?: number): Promise<WhatsAppMessagePageInfo> {
    const query = new URLSearchParams({ limit: String(limit) })
    if (before !== undefined) query.set('before', String(before))
    return this.request<WhatsAppMessagePageInfo>('GET', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages?${query.toString()}`)
  }

  async fetchWhatsAppMedia(chatId: string, messageId: string): Promise<Blob> {
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/media`
    const response = await apiFetch(url, { method: 'GET', headers: this.buildHeaders('GET', false) })
    if (response.status === 401) {
      await this.handleAuthFailure()
    }
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return response.blob()
  }

  async fetchWhatsAppThumb(chatId: string, messageId: string): Promise<Blob> {
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/thumb`
    const response = await apiFetch(url, { method: 'GET', headers: this.buildHeaders('GET', false) })
    if (response.status === 401) {
      await this.handleAuthFailure()
    }
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return response.blob()
  }

  async fetchWhatsAppAvatar(chatId: string): Promise<Blob | null> {
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/avatar`
    const response = await apiFetch(url, { method: 'GET', headers: this.buildHeaders('GET', false) })
    if (response.status === 401) {
      await this.handleAuthFailure()
    }
    // 204 (and 404 from an older server): the chat has no picture.
    if (response.status === 204 || response.status === 404) return null
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return response.blob()
  }

  async markWhatsAppChatRead(chatId: string): Promise<void> {
    await this.request<void>('POST', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/read`)
  }

  async sendWhatsAppMessage(chatId: string, text: string, replyTo?: string): Promise<void> {
    await this.request<void>('POST', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/send`, replyTo === undefined ? { text } : { text, replyTo })
  }

  async reactToWhatsAppMessage(chatId: string, messageId: string, emoji: string): Promise<void> {
    await this.request<void>('PUT', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/reaction`, { emoji })
  }

  async deleteWhatsAppMessage(chatId: string, messageId: string, scope: 'me' | 'everyone'): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}?scope=${scope}`)
  }

  async sendWhatsAppFile(chatId: string, file: File, caption: string, replyTo?: string): Promise<void> {
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/send-file`
    const formData = new FormData()
    formData.append('file', file)
    formData.append('caption', caption)
    if (replyTo !== undefined) formData.append('replyTo', replyTo)
    await this.requestMultipart<void>('POST', url, formData)
  }

  async loadWhatsAppMedia(chatId: string, messageId: string): Promise<{ mime: string; size: number }> {
    return this.request<{ mime: string; size: number }>('POST', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/media`)
  }

  async reloadWhatsAppPreviews(chatId: string): Promise<WhatsAppPreviewReloadInfo> {
    return this.request<WhatsAppPreviewReloadInfo>('POST', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/previews/reload`)
  }

  async getWhatsAppPreviewReload(chatId: string): Promise<WhatsAppPreviewReloadInfo> {
    return this.request<WhatsAppPreviewReloadInfo>('GET', `/api/v1/whatsapp/chats/${encodeURIComponent(chatId)}/previews/reload`)
  }

  async importWhatsApp(chatId?: string, messageIds?: string[]): Promise<WhatsAppImportResultInfo> {
    const body = chatId === undefined ? undefined : messageIds === undefined ? { chatId } : { chatId, messageIds }
    return this.request<WhatsAppImportResultInfo>('POST', '/api/v1/whatsapp/import', body)
  }

  // --- OwnTracks methods ---

  async getOwnTracksConfig(): Promise<OwnTracksConfigInfo> {
    return this.request<OwnTracksConfigInfo>('GET', `/api/v1/owntracks/config`)
  }

  async saveOwnTracksConfig(patch: Partial<Omit<OwnTracksConfigInfo, 'tokenSet' | 'feedId'>>): Promise<OwnTracksConfigInfo> {
    return this.request<OwnTracksConfigInfo>('PUT', `/api/v1/owntracks/config`, patch)
  }

  async createOwnTracksToken(): Promise<string> {
    const result = await this.request<{ token: string }>('POST', `/api/v1/owntracks/token`)
    return result.token
  }

  async removeOwnTracksToken(): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/owntracks/token`)
  }

  async getOwnTracksRecent(): Promise<OwnTracksRecentInfo[]> {
    return this.request<OwnTracksRecentInfo[]>('GET', `/api/v1/owntracks/recent`)
  }

  async getOwnTracksPlaces(): Promise<OwnTracksPlaceInfo[]> {
    return this.request<OwnTracksPlaceInfo[]>('GET', `/api/v1/owntracks/places`)
  }

  async addOwnTracksPlace(place: Omit<OwnTracksPlaceInfo, 'id'>): Promise<OwnTracksPlaceInfo> {
    return this.request<OwnTracksPlaceInfo>('POST', `/api/v1/owntracks/places`, place)
  }

  async updateOwnTracksPlace(id: string, place: Omit<OwnTracksPlaceInfo, 'id'>): Promise<OwnTracksPlaceInfo> {
    return this.request<OwnTracksPlaceInfo>('PUT', `/api/v1/owntracks/places/${id}`, place)
  }

  async removeOwnTracksPlace(id: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/owntracks/places/${id}`)
  }

  async getOwnTracksSpots(): Promise<OwnTracksSpotInfo[]> {
    return this.request<OwnTracksSpotInfo[]>('GET', `/api/v1/owntracks/spots`)
  }

  async lookupOwnTracksPlaces(lat: number, lon: number, query?: string): Promise<OwnTracksSuggestionInfo[]> {
    return this.request<OwnTracksSuggestionInfo[]>('POST', `/api/v1/owntracks/lookup`, query ? { lat, lon, query } : { lat, lon })
  }

  async rewriteOwnTracksDays(): Promise<{ total: number }> {
    return this.request<{ total: number }>('POST', `/api/v1/owntracks/rewrite`)
  }

  async getOwnTracksStatus(): Promise<OwnTracksStatusInfo> {
    return this.request<OwnTracksStatusInfo>('GET', `/api/v1/owntracks/status`)
  }

  // --- Timeline methods ---

  async getTimelineConfig(): Promise<TimelineConfigInfo> {
    return this.request<TimelineConfigInfo>('GET', `/api/v1/timeline/config`)
  }

  async saveTimelineConfig(patch: Partial<Omit<TimelineConfigInfo, 'googleKeySet'>>): Promise<TimelineConfigInfo> {
    return this.request<TimelineConfigInfo>('PUT', `/api/v1/timeline/config`, patch)
  }

  async saveTimelineGoogleKey(key: string): Promise<TimelineConfigInfo> {
    return this.request<TimelineConfigInfo>('PUT', `/api/v1/timeline/google-key`, { key })
  }

  async removeTimelineGoogleKey(): Promise<TimelineConfigInfo> {
    return this.request<TimelineConfigInfo>('DELETE', `/api/v1/timeline/google-key`)
  }

  async getTimelineNaming(): Promise<TimelineNamingStatus> {
    return this.request<TimelineNamingStatus>('GET', `/api/v1/timeline/names`)
  }

  async startTimelineNaming(): Promise<TimelineNamingStatus> {
    return this.request<TimelineNamingStatus>('POST', `/api/v1/timeline/names`)
  }

  async listTimelineDays(): Promise<string[]> {
    return (await this.request<{ days: string[] }>('GET', `/api/v1/timeline/days`)).days
  }

  async getTimelineDay(date: string): Promise<TimelineDayInfo> {
    return this.request<TimelineDayInfo>('GET', `/api/v1/timeline/days/${date}`)
  }

  async patchTimelineEntry(date: string, key: string, patch: TimelineEntryPatchInfo, etag: string): Promise<TimelineDayInfo> {
    return this.request<TimelineDayInfo>('PATCH', `/api/v1/timeline/days/${date}/entries/${encodeURIComponent(key)}`, { ...patch, etag })
  }

  async deleteTimelineEntry(date: string, key: string, etag: string): Promise<TimelineDayInfo> {
    return this.request<TimelineDayInfo>('DELETE', `/api/v1/timeline/days/${date}/entries/${encodeURIComponent(key)}?etag=${encodeURIComponent(etag)}`)
  }

  async addTimelineEntry(date: string, entry: TimelineNewEntryInfo, etag: string): Promise<TimelineDayInfo> {
    return this.request<TimelineDayInfo>('POST', `/api/v1/timeline/days/${date}/entries`, { ...entry, etag })
  }

  async searchTimelinePlaces(point: TimelinePointInfo, query?: string): Promise<TimelinePlaceChoiceInfo[]> {
    const q = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon) })
    if (query && query.trim() !== '') q.set('q', query.trim())
    return (await this.request<{ places: TimelinePlaceChoiceInfo[] }>('GET', `/api/v1/timeline/nearby?${q}`)).places
  }

  async importTimeline(file: File): Promise<TimelineImportResultInfo> {
    const formData = new FormData()
    formData.append('file', file)
    return this.requestMultipart<TimelineImportResultInfo>('POST', `/api/v1/timeline/import`, formData)
  }

  // --- Spellcheck dictionary methods ---

  /** Get the vault's personal spellcheck word list. */
  async getSpellcheckWords(vaultId: string): Promise<{ words: string[] }> {
    return this.request<{ words: string[] }>('GET', `/api/v1/vaults/${vaultId}/spellcheck/words`)
  }

  /** Add words to the vault's personal spellcheck word list; returns the full list. */
  async addSpellcheckWords(vaultId: string, words: string[]): Promise<{ words: string[] }> {
    return this.request<{ words: string[] }>('POST', `/api/v1/vaults/${vaultId}/spellcheck/words`, { words })
  }

  /** Remove a word from the vault's personal spellcheck word list; returns the full list. */
  async removeSpellcheckWord(vaultId: string, word: string): Promise<{ words: string[] }> {
    // POST with the word in the body: `..` and `/` do not survive a URL path.
    return this.request<{ words: string[] }>('POST', `/api/v1/vaults/${vaultId}/spellcheck/words/remove`, { word })
  }

  // --- Property type methods ---

  /** Get the property type registry for a vault. */
  async getPropertyTypes(vaultId: string): Promise<PropertyTypeRegistry> {
    return this.request<PropertyTypeRegistry>('GET', `/api/v1/vaults/${vaultId}/property-types`)
  }

  /** Set (upsert) a single property key's type in the vault's type registry. */
  async setPropertyType(vaultId: string, key: string, type: PropertyType): Promise<PropertyTypeRegistry> {
    return this.request<PropertyTypeRegistry>('PUT', `/api/v1/vaults/${vaultId}/property-types/${encodeURIComponent(key)}`, { type })
  }

  // --- Plugin methods ---

  /** List all installed plugins for a vault. */
  async listPlugins(vaultId: string): Promise<{ plugins: PluginManifest[] }> {
    return this.request<{ plugins: PluginManifest[] }>('GET', `/api/v1/vaults/${vaultId}/plugins`)
  }

  /** Upload/install a plugin (ZIP file). */
  async uploadPlugin(vaultId: string, file: File): Promise<PluginInstallResult> {
    const formData = new FormData()
    formData.append('file', file)
    return this.requestMultipart<PluginInstallResult>('POST', `/api/v1/vaults/${vaultId}/plugins`, formData)
  }

  /** Get a specific plugin's manifest. */
  async getPlugin(vaultId: string, pluginId: string): Promise<PluginManifest> {
    return this.request<PluginManifest>('GET', `/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}`)
  }

  /** Delete/uninstall a plugin. */
  async deletePlugin(vaultId: string, pluginId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}`)
  }

  /** Load a plugin's JavaScript bundle. */
  async loadBundle(vaultId: string, pluginId: string): Promise<string> {
    const headers = this.buildHeaders('GET', false)
    const response = await apiFetch(`/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}/bundle`, { method: 'GET', headers })

    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    return response.text()
  }

  /** Load a plugin's styles (returns null if none exist). */
  async loadStyles(vaultId: string, pluginId: string): Promise<string | null> {
    const headers = this.buildHeaders('GET', false)
    const response = await apiFetch(`/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}/styles`, { method: 'GET', headers })

    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (response.status === 204 || response.status === 404) {
      return null
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    return response.text()
  }

  /** Load a plugin's settings. */
  async loadSettings(vaultId: string, pluginId: string): Promise<unknown | null> {
    const headers = this.buildHeaders('GET', false)
    const response = await apiFetch(`/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}/settings`, { method: 'GET', headers })

    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (response.status === 404) {
      return null
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    const text = await response.text()
    if (!text) {
      return null
    }

    return parseJsonBody<unknown>(text, response.status)
  }

  /** Save a plugin's settings. */
  async saveSettings(vaultId: string, pluginId: string, data: unknown): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}/settings`, data)
  }

  // --- Vault app.json ---

  async getAppConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/app-config`)
    return result.config
  }

  async patchAppConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/app-config`, patch)
    return result.config
  }

  // --- Vault appearance.json ---

  async getAppearanceConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/appearance-config`)
    return result.config
  }

  async patchAppearanceConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/appearance-config`, patch)
    return result.config
  }

  // --- Vault graph.json ---

  async getGraphConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/graph-config`)
    return result.config
  }

  async patchGraphConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/graph-config`, patch)
    return result.config
  }

  // --- Vault bookmarks.json ---

  async getBookmarksConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/bookmarks-config`)
    return result.config
  }

  async patchBookmarksConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/bookmarks-config`, patch)
    return result.config
  }

  // --- Vault hotkeys.json ---

  async getHotkeysConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/hotkeys-config`)
    return result.config
  }

  async patchHotkeysConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/hotkeys-config`, patch)
    return result.config
  }

  // --- Vault page-preview.json ---

  async getPagePreviewConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/page-preview-config`)
    return result.config
  }

  async patchPagePreviewConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/page-preview-config`, patch)
    return result.config
  }

  // --- Vault command-palette.json ---

  async getCommandPaletteConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/command-palette-config`)
    return result.config
  }

  async patchCommandPaletteConfig(vaultId: string, patch: { pinned: string[] }): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/command-palette-config`, patch)
    return result.config
  }

  // --- File explorer sort order (workspace.json) ---

  async getExplorerSortConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/explorer-sort-config`)
    return result.config
  }

  async patchExplorerSortConfig(vaultId: string, patch: { sortOrder: string }): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/explorer-sort-config`, patch)
    return result.config
  }

  // --- Vault workspaces.json ---

  async getWorkspacesConfig(vaultId: string): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('GET', `/api/v1/vaults/${vaultId}/workspaces-config`)
    return result.config
  }

  async patchWorkspacesConfig(vaultId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.request<{ config: Record<string, unknown> }>('PATCH', `/api/v1/vaults/${vaultId}/workspaces-config`, patch)
    return result.config
  }

  // --- Vault Keychain ---

  async listKeychainSecrets(vaultId: string): Promise<string[]> {
    const result = await this.request<{ ids: string[] }>('GET', `/api/v1/vaults/${vaultId}/keychain`)
    return result.ids
  }

  async getKeychainSecret(vaultId: string, secretId: string): Promise<string | null> {
    const headers = this.buildHeaders('GET', false)
    const response = await apiFetch(`/api/v1/vaults/${vaultId}/keychain/${encodeURIComponent(secretId)}`, { method: 'GET', headers })

    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (response.status === 404) {
      return null
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    return parseJsonBody<{ value: string }>(await response.text(), response.status).value
  }

  async setKeychainSecret(vaultId: string, secretId: string, value: string): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/keychain/${encodeURIComponent(secretId)}`, { value })
  }

  async deleteKeychainSecret(vaultId: string, secretId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/keychain/${encodeURIComponent(secretId)}`)
  }

  /** Load the plugin registry for a vault. */
  async loadRegistry(vaultId: string): Promise<PluginRegistryData> {
    return this.request<PluginRegistryData>('GET', `/api/v1/vaults/${vaultId}/plugins/registry`)
  }

  /** Save the plugin registry for a vault. */
  async saveRegistry(vaultId: string, registry: PluginRegistryData): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/plugins/registry`, registry)
  }

  // --- CSS Snippet methods ---

  /** List all CSS snippets for a vault. */
  async listSnippets(vaultId: string): Promise<{ snippets: SnippetMeta[] }> {
    return this.request<{ snippets: SnippetMeta[] }>('GET', `/api/v1/vaults/${vaultId}/snippets`)
  }

  /** Create a new snippet (upload or empty). Rejects with 409 if the filename already exists. */
  async createSnippet(vaultId: string, filename: string, content: string): Promise<SnippetMeta> {
    return this.request<SnippetMeta>('POST', `/api/v1/vaults/${vaultId}/snippets`, { filename, content })
  }

  /** Load a snippet's CSS content. */
  async loadSnippetContent(vaultId: string, snippetId: string): Promise<string> {
    const headers = this.buildHeaders('GET', false)
    const response = await apiFetch(`/api/v1/vaults/${vaultId}/snippets/${encodeURIComponent(snippetId)}`, { method: 'GET', headers })

    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    return response.text()
  }

  /** Save (overwrite) a snippet's CSS content. */
  async saveSnippetContent(vaultId: string, snippetId: string, content: string): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/snippets/${encodeURIComponent(snippetId)}`, { content })
  }

  /** Delete a snippet. */
  async deleteSnippet(vaultId: string, snippetId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/snippets/${encodeURIComponent(snippetId)}`)
  }

  /** Load the snippet activation registry for a vault. */
  async loadSnippetRegistry(vaultId: string): Promise<SnippetRegistryData> {
    return this.request<SnippetRegistryData>('GET', `/api/v1/vaults/${vaultId}/snippets/registry`)
  }

  /** Save the snippet activation registry for a vault. */
  async saveSnippetRegistry(vaultId: string, registry: SnippetRegistryData): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/snippets/registry`, registry)
  }

  // --- Obsidian Theme methods ---

  /** List the vault's themes together with the active theme id. */
  async listThemes(vaultId: string): Promise<{ themes: ThemeMeta[]; activeThemeId: string | null }> {
    return this.request<{ themes: ThemeMeta[]; activeThemeId: string | null }>('GET', `/api/v1/vaults/${vaultId}/themes`)
  }

  /** Id of the vault's active theme. */
  async getActiveTheme(vaultId: string): Promise<string | null> {
    const result = await this.request<{ themeId: string | null }>('GET', `/api/v1/vaults/${vaultId}/themes/active`)
    return result.themeId
  }

  /** Load a theme's CSS and metadata. */
  async loadTheme(vaultId: string, themeId: string): Promise<{ css: string; meta: ThemeMeta }> {
    return this.request<{ css: string; meta: ThemeMeta }>('GET', `/api/v1/vaults/${vaultId}/themes/${encodeURIComponent(themeId)}`)
  }

  /** Create or overwrite a theme. */
  async saveTheme(vaultId: string, themeId: string, css: string, manifest?: Partial<ThemeManifest>): Promise<ThemeMeta> {
    return this.request<ThemeMeta>('PUT', `/api/v1/vaults/${vaultId}/themes/${encodeURIComponent(themeId)}`, { css, manifest })
  }

  /** Delete a theme. */
  async deleteTheme(vaultId: string, themeId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/themes/${encodeURIComponent(themeId)}`)
  }

  /** Select the vault's theme (null = Slatebase default). */
  async setActiveTheme(vaultId: string, themeId: string | null): Promise<void> {
    await this.request<void>('PUT', `/api/v1/vaults/${vaultId}/themes/active`, { themeId })
  }

  // --- Community theme store ---

  /** The community theme catalog. */
  async listStoreThemes(): Promise<CommunityThemeCatalog> {
    return this.request<CommunityThemeCatalog>('GET', '/api/v1/theme-store/themes')
  }

  /** Download a catalog theme into the vault. */
  async installStoreTheme(vaultId: string, repo: string, options: InstallStoreThemeOptions = {}): Promise<ThemeMeta> {
    return this.request<ThemeMeta>('POST', `/api/v1/vaults/${vaultId}/theme-store/install`, {
      repo,
      replace: options.replace ?? false,
      activate: options.activate ?? false,
      ...(options.themeId !== undefined ? { themeId: options.themeId } : {}),
    })
  }

  /** Compare the vault's installed themes with the catalog. */
  async checkStoreThemeUpdates(vaultId: string): Promise<ThemeUpdateCheck> {
    return this.request<ThemeUpdateCheck>('GET', `/api/v1/vaults/${vaultId}/theme-store/updates`)
  }

  // --- Public share links ---

  /** Create a public link for a note. */
  async createPublicShare(vaultId: string, input: CreatePublicShareInput): Promise<CreatedPublicShare> {
    return this.request<CreatedPublicShare>('POST', `/api/v1/vaults/${vaultId}/public-shares`, input)
  }

  /** Public links of a vault. */
  async listPublicShares(vaultId: string): Promise<PublicShareSummary[]> {
    return (await this.request<{ shares: PublicShareSummary[] }>('GET', `/api/v1/vaults/${vaultId}/public-shares`)).shares
  }

  /** The caller's own public links across vaults. */
  async listMyPublicShares(): Promise<PublicShareSummary[]> {
    return (await this.request<{ shares: PublicShareSummary[] }>('GET', '/api/v1/public-shares')).shares
  }

  /** Embeds a public link for the note would include. */
  async previewPublicShare(vaultId: string, path: string): Promise<EmbedPreviewEntry[]> {
    const url = `/api/v1/vaults/${vaultId}/public-shares/preview?path=${encodeURIComponent(path)}`
    return (await this.request<{ embeds: EmbedPreviewEntry[] }>('GET', url)).embeds
  }

  /** Change expiry and/or password of a public link. */
  async updatePublicShare(vaultId: string, id: string, input: UpdatePublicShareInput): Promise<PublicShareSummary> {
    return (await this.request<{ share: PublicShareSummary }>('PUT', `/api/v1/vaults/${vaultId}/public-shares/${id}`, input)).share
  }

  /** Give a public link a new URL, keeping its password and expiry. */
  async regeneratePublicShare(vaultId: string, id: string): Promise<CreatedPublicShare> {
    return this.request<CreatedPublicShare>('POST', `/api/v1/vaults/${vaultId}/public-shares/${id}/regenerate`, {})
  }

  /** Revoke a public link of a vault. */
  async revokePublicShare(vaultId: string, id: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/public-shares/${id}`)
  }

  /** Revoke one of the caller's own public links. */
  async revokeMyPublicShare(id: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/public-shares/${id}`)
  }

  // --- Git-Sync methods ---

  /** Load a vault's git-sync branch + remotes (no credentials). */
  async getGitSyncData(vaultId: string): Promise<GitSyncVaultInfo> {
    return this.request<GitSyncVaultInfo>('GET', `/api/v1/vaults/${vaultId}/git-sync`)
  }

  /** Update the shared local branch used by all of a vault's remotes. */
  async setGitSyncBranch(vaultId: string, branch: string): Promise<{ branch: string }> {
    return this.request<{ branch: string }>('PATCH', `/api/v1/vaults/${vaultId}/git-sync/branch`, { branch })
  }

  /** Generate a fresh ed25519 keypair server-side. Not persisted — submit the returned privateKey via create/update. */
  async generateGitSyncSshKey(vaultId: string): Promise<GeneratedSshKeyPair> {
    return this.request<GeneratedSshKeyPair>('POST', `/api/v1/vaults/${vaultId}/git-sync/generate-ssh-key`)
  }

  /** Create a new git-sync remote. */
  async createGitSyncRemote(vaultId: string, input: CreateGitSyncRemoteInput): Promise<GitSyncRemoteInfo> {
    return this.request<GitSyncRemoteInfo>('POST', `/api/v1/vaults/${vaultId}/git-sync/remotes`, input)
  }

  /** Update an existing git-sync remote. */
  async updateGitSyncRemote(vaultId: string, remoteId: string, input: UpdateGitSyncRemoteInput): Promise<GitSyncRemoteInfo> {
    return this.request<GitSyncRemoteInfo>('PATCH', `/api/v1/vaults/${vaultId}/git-sync/remotes/${remoteId}`, input)
  }

  /** Delete a git-sync remote. */
  async deleteGitSyncRemote(vaultId: string, remoteId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/git-sync/remotes/${remoteId}`)
  }

  /** Manually trigger a sync run for one remote. */
  async triggerGitSyncNow(vaultId: string, remoteId: string): Promise<GitSyncRunOutcome> {
    return this.request<GitSyncRunOutcome>('POST', `/api/v1/vaults/${vaultId}/git-sync/remotes/${remoteId}/sync-now`)
  }

  /** Load the last-run status for one remote. */
  async getGitSyncStatus(vaultId: string, remoteId: string): Promise<GitSyncRemoteStatusInfo> {
    return this.request<GitSyncRemoteStatusInfo>('GET', `/api/v1/vaults/${vaultId}/git-sync/remotes/${remoteId}/status`)
  }

  // --- Mail-Import methods ---

  /** List a vault's mail-import configs (no passwords). */
  async listMailImportConfigs(): Promise<{ configs: MailImportConfigInfo[] }> {
    return this.request<{ configs: MailImportConfigInfo[] }>('GET', '/api/v1/mail-import')
  }

  /** Create a new mail-import config. */
  async createMailImportConfig(input: CreateMailImportConfigInput): Promise<MailImportConfigInfo> {
    return this.request<MailImportConfigInfo>('POST', '/api/v1/mail-import', input)
  }

  /** Update an existing mail-import config. */
  async updateMailImportConfig(configId: string, input: UpdateMailImportConfigInput): Promise<MailImportConfigInfo> {
    return this.request<MailImportConfigInfo>('PATCH', `/api/v1/mail-import/${configId}`, input)
  }

  /** Delete a mail-import config. */
  async deleteMailImportConfig(configId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/mail-import/${configId}`)
  }

  /** List the account's real IMAP mailbox folder tree, to pick an exact path instead of guessing it. */
  async getMailImportMailboxTree(configId: string): Promise<{ tree: MailboxTreeNode[] }> {
    return this.request<{ tree: MailboxTreeNode[] }>('GET', `/api/v1/mail-import/${configId}/mailbox-tree`)
  }

  /** Manually trigger an import run for one config. */
  async triggerMailImportNow(configId: string): Promise<MailImportRunOutcome> {
    return this.request<MailImportRunOutcome>('POST', `/api/v1/mail-import/${configId}/import-now`)
  }

  /** Load the last-run status for one config. */
  async getMailImportStatus(configId: string): Promise<MailImportRunStatusInfo> {
    return this.request<MailImportRunStatusInfo>('GET', `/api/v1/mail-import/${configId}/status`)
  }

  async listMailMessages(configId: string, folder: string, options: { before?: number | undefined; query?: string | undefined; signal?: AbortSignal | undefined } = {}): Promise<MailListPageInfo> {
    const params = new URLSearchParams({ folder })
    if (options.before !== undefined) params.set('before', String(options.before))
    if (options.query) params.set('q', options.query)
    return this.requestSignal<MailListPageInfo>(`/api/v1/mail-import/${configId}/folders/messages?${params.toString()}`, options.signal)
  }

  async getMailMessage(configId: string, folder: string, uid: number, signal?: AbortSignal): Promise<MailDetailInfo> {
    const params = new URLSearchParams({ folder, uid: String(uid) })
    return this.requestSignal<MailDetailInfo>(`/api/v1/mail-import/${configId}/folders/message?${params.toString()}`, signal)
  }

  async downloadMailAttachment(configId: string, folder: string, uid: number, index: number): Promise<Blob> {
    const params = new URLSearchParams({ folder, uid: String(uid), index: String(index) })
    const url = `/api/v1/mail-import/${configId}/folders/message/attachment?${params.toString()}`
    const response = await apiFetch(url, { method: 'GET', headers: this.buildHeaders('GET', false) })
    if (response.status === 401) {
      await this.handleAuthFailure()
    }
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return response.blob()
  }

  async importMailMessages(configId: string, folder: string, uids: number[], options: { markSeen: boolean; force: boolean }): Promise<{ results: MailImportItemResultInfo[] }> {
    return this.request<{ results: MailImportItemResultInfo[] }>('POST', `/api/v1/mail-import/${configId}/import`, { folder, uids, ...options })
  }

  async getMailOAuthApps(): Promise<OAuthAppsInfo<MailOAuthProviderId>> {
    return this.request('GET', '/api/v1/mail-oauth/providers')
  }

  async setMailOAuthApp(provider: MailOAuthProviderId, clientId: string, clientSecret?: string): Promise<OAuthAppsInfo<MailOAuthProviderId>> {
    return this.request('PUT', `/api/v1/mail-oauth/providers/${provider}`, { clientId, ...(clientSecret !== undefined ? { clientSecret } : {}) })
  }

  async startMailOAuth(provider: MailOAuthProviderId, vaultId: string, reauthConfigId?: string): Promise<{ authUrl: string }> {
    return this.request('POST', '/api/v1/mail-oauth/start', { provider, vaultId, ...(reauthConfigId ? { reauthConfigId } : {}) })
  }

  async completeMailOAuth(state: string, code: string): Promise<{ config: MailImportConfigInfo }> {
    return this.request('POST', '/api/v1/mail-oauth/complete', { state, code })
  }

  async listCalendarAccounts(): Promise<{ accounts: CalendarAccountInfo[] }> {
    return this.request('GET', `/api/v1/calendar/accounts`)
  }

  async deleteCalendarAccount(accountId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/calendar/accounts/${accountId}`)
  }

  async listCalendars(signal?: AbortSignal): Promise<{ calendars: CalendarInfo[]; errors: CalendarPartialErrorInfo[] }> {
    return this.requestSignal(`/api/v1/calendar/calendars`, signal)
  }

  async listCalendarEvents(query: { from: string; to: string; calendars: { accountId: string; calendarId: string }[] }, signal?: AbortSignal): Promise<{ events: CalendarEventInfo[]; errors: CalendarPartialErrorInfo[] }> {
    const params = new URLSearchParams({ from: query.from, to: query.to })
    for (const calendar of query.calendars) params.append('calendar', `${calendar.accountId}:${calendar.calendarId}`)
    return this.requestSignal(`/api/v1/calendar/events?${params.toString()}`, signal)
  }

  async getCalendarOAuthApps(): Promise<OAuthAppsInfo<CalendarProviderId>> {
    return this.request('GET', `/api/v1/calendar-oauth/providers`)
  }

  async setCalendarOAuthApp(provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<OAuthAppsInfo<CalendarProviderId>> {
    return this.request('PUT', `/api/v1/calendar-oauth/providers/${provider}`, { clientId, ...(clientSecret !== undefined ? { clientSecret } : {}) })
  }

  async startCalendarOAuth(provider: CalendarProviderId, reauthAccountId?: string): Promise<{ authUrl: string }> {
    return this.request('POST', `/api/v1/calendar-oauth/start`, { provider, ...(reauthAccountId ? { reauthAccountId } : {}) })
  }

  async completeCalendarOAuth(state: string, code: string): Promise<{ account: CalendarAccountInfo }> {
    return this.request('POST', '/api/v1/calendar-oauth/complete', { state, code })
  }

  /** GET with an abort signal (the mail view cancels stale requests when the user clicks on). */
  private async requestSignal<T>(url: string, signal?: AbortSignal): Promise<T> {
    const init = (): RequestInit => ({ method: 'GET', headers: this.buildHeaders('GET', false), ...(signal ? { signal } : {}) })
    return this.handleResponse<T>(await apiFetch(url, init()), () => apiFetch(url, init()))
  }

  // --- Plugin Store methods ---

  /** Get community plugin list from store. */
  async getStorePlugins(): Promise<{ plugins: CommunityPluginEntry[]; cachedAt: string; total: number }> {
    return this.request<{ plugins: CommunityPluginEntry[]; cachedAt: string; total: number }>('GET', '/api/v1/plugin-store/plugins')
  }

  /** Install a plugin from the community store. */
  async installFromStore(vaultId: string, pluginId: string, repo: string): Promise<PluginInstallResult> {
    return this.request<PluginInstallResult>('POST', `/api/v1/vaults/${vaultId}/plugins/store-install`, { pluginId, repo })
  }

  /** Check for updates for installed plugins. */
  async checkPluginUpdates(vaultId: string): Promise<UpdateCheckResult> {
    return this.request<UpdateCheckResult>('POST', `/api/v1/vaults/${vaultId}/plugins/check-updates`)
  }

  /** Update a single plugin to latest version. */
  async updatePlugin(vaultId: string, pluginId: string): Promise<PluginInstallResult> {
    return this.request<PluginInstallResult>('POST', `/api/v1/vaults/${vaultId}/plugins/${encodeURIComponent(pluginId)}/update`)
  }

  /** Update all plugins with available updates. */
  async updateAllPlugins(vaultId: string): Promise<BulkUpdateResult> {
    return this.request<BulkUpdateResult>('POST', `/api/v1/vaults/${vaultId}/plugins/update-all`)
  }

  /** Fetch a plugin's README.md from GitHub via the backend proxy. */
  async getPluginReadme(repo: string): Promise<string> {
    const url = `https://raw.githubusercontent.com/${repo}/HEAD/README.md`
    const result = await this.request<{ status: number; headers: Record<string, string>; text: string }>('POST', '/api/v1/proxy', {
      url,
      method: 'GET',
    })
    // The proxy answers 200 and reports the upstream status inside the body: a GitHub 404 page is not a README.
    if (typeof result.status !== 'number' || result.status < 200 || result.status >= 300) {
      const error: AppError = { code: 'UPSTREAM_ERROR', message: `GitHub answered with status ${String(result.status)} for the README of ${repo}` }
      throw error
    }
    return result.text
  }

  /** Get release stats (downloads, last updated) for all plugins. */
  async getPluginStats(): Promise<PluginStatsResponse> {
    return this.request<PluginStatsResponse>('GET', '/api/v1/plugin-store/plugins/stats')
  }

  // --- Feature Toggle methods ---

  /** Load features visible to the current user (name + enabled). */
  async loadFeatures(): Promise<FeatureTogglePublicInfo[]> {
    return this.request<FeatureTogglePublicInfo[]>('GET', '/api/v1/features')
  }

  /** Load all features with admin details (name, enabled, type, description). */
  async loadAdminFeatures(): Promise<FeatureToggleState[]> {
    return this.request<FeatureToggleState[]>('GET', '/api/v1/admin/features')
  }

  /** Toggle a feature's enabled state (admin only). */
  async toggleAdminFeature(name: string, enabled: boolean): Promise<FeatureToggleUpdateResult> {
    return this.request<FeatureToggleUpdateResult>('PUT', `/api/v1/admin/features/${encodeURIComponent(name)}`, { enabled })
  }

  // --- Search methods ---

  /** Search text files within a single vault. */
  async searchVault(vaultId: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    const query = new URLSearchParams(params).toString()
    return this.request<unknown>('GET', `/api/v1/vaults/${vaultId}/search?${query}`, undefined, undefined, signal)
  }

  /** Search text files across multiple vaults. */
  async searchMultiVault(params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    const query = new URLSearchParams(params).toString()
    return this.request<unknown>('GET', `/api/v1/search?${query}`, undefined, undefined, signal)
  }

  /** Replace text occurrences within a vault. */
  async replaceInVault(vaultId: string, body: object): Promise<unknown> {
    return this.request<unknown>('POST', `/api/v1/vaults/${vaultId}/replace`, body)
  }

  // --- Upload methods ---

  // --- Statistics methods ---

  /** Get aggregated statistics for a vault (file count, folder count, total size). */
  async getVaultStatistics(vaultId: string): Promise<{ fileCount: number; folderCount: number; totalSizeBytes: number; formattedSize: string }> {
    return this.request<{ fileCount: number; folderCount: number; totalSizeBytes: number; formattedSize: string }>('GET', `/api/v1/vaults/${vaultId}/statistics`)
  }

  // --- Upload methods ---

  /** Upload files to a vault directory. Returns uploaded file info. */
  async uploadFiles(vaultId: string, files: File[], targetDir: string): Promise<{ uploaded: Array<{ fileName: string; path: string }> }> {
    const formData = new FormData()
    for (const file of files) {
      formData.append('file', file)
    }
    formData.append('targetDir', targetDir)

    return this.requestMultipart<{ uploaded: Array<{ fileName: string; path: string }> }>('POST', `/api/v1/vaults/${vaultId}/upload`, formData)
  }

  /** Upload a single image from clipboard paste. Uses paste mode (10 MB limit, auto-generated filename). */
  async uploadImagePaste(vaultId: string, file: File, targetDir: string): Promise<{ uploaded: Array<{ fileName: string; path: string }> }> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('targetDir', targetDir)

    return this.requestMultipart<{ uploaded: Array<{ fileName: string; path: string }> }>('POST', `/api/v1/vaults/${vaultId}/upload?paste=true`, formData)
  }

  // --- Voice transcription ---

  /** Transcribe a recorded audio blob to text via the self-hosted Whisper backend. */
  async transcribe(vaultId: string, audio: Blob, options?: TranscribeOptions): Promise<TranscriptionResult> {
    const formData = new FormData()
    formData.append('audio', audio, 'recording')
    if (options?.language) {
      formData.append('language', options.language)
    }

    return this.requestMultipart<TranscriptionResult>('POST', `/api/v1/vaults/${vaultId}/transcribe`, formData)
  }

  // --- Template methods ---

  /** List available templates for a vault. */
  async listTemplates(vaultId: string): Promise<{ templates: Array<{ name: string; path: string }> }> {
    return this.request<{ templates: Array<{ name: string; path: string }> }>('GET', `/api/v1/vaults/${vaultId}/templates`)
  }

  /** Create a new file from a template. */
  async createFromTemplate(vaultId: string, templateName: string, targetDir: string, fileName: string): Promise<{ path: string; content: string }> {
    return this.request<{ path: string; content: string }>('POST', `/api/v1/vaults/${vaultId}/templates/create`, { templateName, targetDir, fileName })
  }

  // --- File Version methods ---

  /** List all stored versions for a file. */
  async listVersions(vaultId: string, filePath: string): Promise<{ versions: Array<{ timestamp: string; sizeBytes: number }> }> {
    const encodedPath = encodeURIComponent(filePath)
    return this.request<{ versions: Array<{ timestamp: string; sizeBytes: number }> }>('GET', `/api/v1/vaults/${vaultId}/versions?path=${encodedPath}`)
  }

  /** Get the content of a specific file version. */
  async getVersionContent(vaultId: string, filePath: string, timestamp: string): Promise<{ content: string }> {
    const encodedPath = encodeURIComponent(filePath)
    return this.request<{ content: string }>('GET', `/api/v1/vaults/${vaultId}/versions/content?path=${encodedPath}&timestamp=${encodeURIComponent(timestamp)}`)
  }

  /** Restore a file to a specific version. */
  async restoreVersion(vaultId: string, filePath: string, timestamp: string): Promise<void> {
    await this.request<void>('POST', `/api/v1/vaults/${vaultId}/versions/restore`, { path: filePath, timestamp })
  }

  // --- Trash methods ---

  /** List all trash entries for a vault (sorted by deletion date descending). */
  async listTrash(vaultId: string): Promise<{ entries: TrashEntryInfo[] }> {
    return this.request<{ entries: TrashEntryInfo[] }>('GET', `/api/v1/vaults/${vaultId}/trash`)
  }

  /** Restore a trash entry to its original path. */
  async restoreTrash(vaultId: string, entryId: string): Promise<{ restoredPath: string }> {
    return this.request<{ restoredPath: string }>('POST', `/api/v1/vaults/${vaultId}/trash/${entryId}/restore`)
  }

  /** Permanently delete a trash entry. */
  async deleteTrash(vaultId: string, entryId: string): Promise<void> {
    await this.request<void>('DELETE', `/api/v1/vaults/${vaultId}/trash/${entryId}`)
  }

  // --- Server Version methods ---

  async getVersion(): Promise<{ version: string }> {
    const response = await apiFetch('/api/v1/version')
    if (!response.ok) {
      await handleErrorResponse(response)
    }
    return parseJsonBody<{ version: string }>(await response.text(), response.status)
  }

  // --- Preferences methods ---

  /** Get the current user's recent files list. */
  async getRecentFiles(): Promise<{ entries: RecentFileEntry[] }> {
    return this.request<{ entries: RecentFileEntry[] }>('GET', '/api/v1/users/me/recent-files')
  }

  /** Save the current user's recent files list. */
  async saveRecentFiles(entries: RecentFileEntry[]): Promise<{ entries: RecentFileEntry[] }> {
    return this.request<{ entries: RecentFileEntry[] }>('PUT', '/api/v1/users/me/recent-files', { entries })
  }

  /** Get the current user's favorites. */
  async getFavorites(): Promise<{ entries: FavoriteEntry[] }> {
    return this.request<{ entries: FavoriteEntry[] }>('GET', '/api/v1/users/me/favorites')
  }

  /** Save the current user's favorites. */
  async saveFavorites(entries: FavoriteEntry[]): Promise<{ entries: FavoriteEntry[] }> {
    return this.request<{ entries: FavoriteEntry[] }>('PUT', '/api/v1/users/me/favorites', { entries })
  }

  /** Get the current user's account-wide UI settings. */
  async getUiSettings(): Promise<{ settings: UserUiSettings }> {
    return this.request<{ settings: UserUiSettings }>('GET', '/api/v1/users/me/ui-settings')
  }

  /** Merge a partial change into the current user's UI settings. */
  async saveUiSettings(patch: UserUiSettingsPatch): Promise<{ settings: UserUiSettings }> {
    return this.request<{ settings: UserUiSettings }>('PATCH', '/api/v1/users/me/ui-settings', patch)
  }

  /** Get the current user's settings for one vault. */
  async getVaultSettings(vaultId: string): Promise<{ settings: UserVaultSettings }> {
    return this.request<{ settings: UserVaultSettings }>('GET', `/api/v1/users/me/vault-settings/${vaultId}`)
  }

  /** Merge a partial change into the current user's settings for one vault. */
  async saveVaultSettings(
    vaultId: string,
    patch: UserVaultSettingsPatch,
  ): Promise<{ settings: UserVaultSettings }> {
    return this.request<{ settings: UserVaultSettings }>('PATCH', `/api/v1/users/me/vault-settings/${vaultId}`, patch)
  }

  // --- Vault Config methods ---

  /** Get the configuration for a vault. */
  async getVaultConfig(vaultId: string): Promise<VaultConfig> {
    return this.request<VaultConfig>('GET', `/api/v1/vaults/${vaultId}/config`)
  }

  /** Update the configuration for a vault (owner only). */
  async saveVaultConfig(vaultId: string, config: Partial<VaultConfig>): Promise<VaultConfig> {
    return this.request<VaultConfig>('PUT', `/api/v1/vaults/${vaultId}/config`, config)
  }

  // --- Welcome Vault methods ---

  /** Creates a welcome vault for the current user. */
  async createWelcomeVault(): Promise<WelcomeVaultResult> {
    return this.request<WelcomeVaultResult>('POST', '/api/v1/welcome-vault')
  }

  // --- Internal helpers ---

  /**
   * Builds the headers for a request, including the CSRF token. The session
   * itself authenticates via the HttpOnly cookie, sent automatically.
   */
  private buildHeaders(method: string, isJson: boolean): Record<string, string> {
    const headers: Record<string, string> = {}

    if (isJson) {
      headers['Content-Type'] = 'application/json'
    }

    if (CSRF_METHODS.has(method) && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken
    }

    // Identifies this tab so the server can echo it back on the resulting
    // `preferences:change` event and this client can skip its own change.
    headers['X-Client-Id'] = CLIENT_ID

    return headers
  }

  /**
   * Handles a response, checking for 401 and 403 CSRF_INVALID (both confirmed
   * against the server before any teardown), and other errors.
   * Returns the parsed JSON body for successful responses, or undefined for 204.
   *
   * `retry` re-sends the request; it is used once, when a missing CSRF token had to be fetched again
   * (the session is alive, so the user's first write must not fail for a token this client merely lacked).
   */
  private async handleResponse<T>(response: Response, retry?: () => Promise<Response>): Promise<T> {
    if (response.status === 401) {
      await this.handleAuthFailure()
      await handleErrorResponse(response)
    }

    if (response.status === 403) {
      const body = await response.clone().json().catch(() => null) as { code?: string } | null
      if (body?.code === 'CSRF_INVALID') {
        // A stale CSRF token and a dead session look identical from here — ask
        // the server which it is before touching local auth state.
        if (this.csrfToken === null) {
          // No token here at all: the session is not necessarily gone (a dev hot reload re-creates this client
          // while the page keeps its login). Fetch the token again instead of leaving every write failing.
          await this.restoreCsrfToken()
          if (retry && this.csrfToken !== null) return this.handleResponse<T>(await retry())
        } else {
          await this.handleAuthFailure()
        }
        // Re-throw the original error either way (caller gets CSRF_INVALID)
        await handleErrorResponse(response)
      }
    }

    if (!response.ok) {
      await handleErrorResponse(response)
    }

    // 204 No Content — nothing to parse
    if (response.status === 204) {
      return undefined as T
    }

    // Some DELETE/POST endpoints return empty body
    const text = await response.text()
    if (!text) {
      return undefined as T
    }

    return parseJsonBody<T>(text, response.status)
  }

  /**
   * Generic JSON request with auth headers and 401 interception.
   */
  private async request<T>(method: string, url: string, body?: unknown, extraHeaders?: Record<string, string>, signal?: AbortSignal): Promise<T> {
    const hasBody = body !== undefined
    const headers = { ...this.buildHeaders(method, hasBody), ...extraHeaders }

    const init: RequestInit = { method, headers }
    if (hasBody) {
      init.body = JSON.stringify(body)
    }
    if (signal) {
      init.signal = signal
    }

    const send = (): Promise<Response> => apiFetch(url, { ...init, headers: { ...this.buildHeaders(method, hasBody), ...extraHeaders } })
    return this.handleResponse<T>(await apiFetch(url, init), send)
  }

  /**
   * FormData request with auth headers and 401 interception.
   * Does not set Content-Type (browser sets multipart boundary automatically).
   */
  private async requestFormData(method: string, url: string, formData: FormData): Promise<void> {
    await this.requestMultipart<void>(method, url, formData)
  }

  /**
   * Multipart request with the CSRF token and `X-Client-Id`; a missing CSRF token is fetched again and the
   * request repeated once (see handleResponse()), so an upload is not lost to a token this client merely lacked.
   * No Content-Type is set: the browser adds the multipart boundary.
   */
  private async requestMultipart<T>(method: string, url: string, formData: FormData): Promise<T> {
    const init = (): RequestInit => ({ method, headers: this.buildHeaders(method, false), body: formData })
    return this.handleResponse<T>(await apiFetch(url, init()), () => apiFetch(url, init()))
  }

  /**
   * Sends a batch of browser errors (`POST /api/v1/error-reports`). Raw `fetch` on purpose: no
   * session handling and no logging, so a failing report can never produce another report.
   * Resolves the HTTP status; rejects only on a network failure.
   */
  async postErrorReports(batch: ErrorReportBatch, keepalive: boolean): Promise<number> {
    const response = await fetch('/api/v1/error-reports', {
      method: 'POST',
      headers: this.buildHeaders('POST', true),
      body: JSON.stringify(batch),
      keepalive,
    })
    if (response.status === 403) {
      // Only "feature off" ends the reporting; a stale CSRF token is also a 403 and must not.
      const body = await response.json().catch(() => null) as { code?: string } | null
      return body?.code === 'FEATURE_DISABLED' ? 403 : 0
    }
    return response.status
  }

  /**
   * Lightweight session probe: GET /api/v1/auth/sessions.
   * Uses raw fetch to avoid recursion through this.request()/handleResponse().
   *
   * Only a 401 counts as proof that the session is gone. Anything else that is
   * not a success — 5xx, 429, a rejected fetch — means we could not find out,
   * which is reported as `unknown` so callers can wait rather than log out.
   */
  async probeSession(): Promise<SessionProbe> {
    try {
      const resp = await apiFetch('/api/v1/auth/sessions', { method: 'GET' })
      if (resp.ok) return 'alive'
      return resp.status === 401 ? 'dead' : 'unknown'
    } catch {
      return 'unknown'
    }
  }

  /**
   * Re-reads the CSRF token from `GET /auth/session` when this client has none. The token is derived from the
   * session on the server, so a live session always yields one. Concurrent failures share one request. A dead or
   * unreachable session changes nothing: only a 401 on a real request ends a session.
   */
  private async restoreCsrfToken(): Promise<void> {
    this.csrfRestore ??= (async () => {
      const result = await this.getSession()
      if (result.status === 'alive' && this.csrfToken === null) {
        this.csrfToken = result.csrfToken
        window.__slatebaseCsrfToken = result.csrfToken
      }
    })()
    try {
      await this.csrfRestore
    } finally {
      this.csrfRestore = null
    }
  }

  /**
   * Reacts to a 401 (or a CSRF failure that might be a dead session) by asking
   * the server whether the session really is gone, and only then clearing local
   * auth state.
   *
   * Two properties matter here:
   *
   * - Concurrent failures share one probe. A page load fires many requests at
   *   once; without this, the first 401 would clear the CSRF token, every
   *   already queued mutating request would then go out without one, each
   *   would come back 401/CSRF_INVALID, and a single spurious failure would
   *   avalanche into a guaranteed logout.
   * - An unconfirmed failure changes nothing. The caller still gets its error,
   *   but the session survives, so a backend restart or a dropped connection no
   *   longer costs the user their login.
   */
  private async handleAuthFailure(): Promise<void> {
    if (this.csrfToken === null) {
      // Already torn down by a concurrent failure — nothing left to do.
      return
    }

    this.authFailureProbe ??= this.probeSession()
    let probe: SessionProbe
    try {
      probe = await this.authFailureProbe
    } finally {
      // Release the shared probe so an unrelated later failure re-checks.
      this.authFailureProbe = null
    }

    if (probe !== 'dead') {
      console.warn(
        `[ApiClient] Auth failure received, but the session still responds (${probe}) — keeping local session`,
      )
      return
    }

    if (this.csrfToken === null) {
      // A concurrent caller that shared this same probe already tore the
      // session down (see the guard above) — avoid firing onSessionExpired twice.
      return
    }

    console.warn('[ApiClient] Server confirmed the session is invalid — clearing local auth state')
    this.csrfToken = null
    if (this.onSessionExpired) {
      this.onSessionExpired()
    }
  }
}
