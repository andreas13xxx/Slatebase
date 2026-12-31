// Mail-Import Routes — Route module for per-user IMAP mail-import accounts.
//
// An account belongs to the signed-in user (not to a vault); each account names the
// vault its notes go to, and that vault must be the user's own.

import type { Context } from 'hono'
import { Hono } from 'hono'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import {
  createMailImportConfigSchema,
  updateMailImportConfigSchema,
  mailImportConfigIdParamSchema,
  mailListQuerySchema,
  mailMessageQuerySchema,
  mailAttachmentQuerySchema,
  mailImportSelectionSchema,
  parseMailDetail,
  extractMailAttachment,
  MailCredentialMissingError,
  MailAuthExpiredError,
  MailOAuthError,
  MailImportConfigNotFoundError,
  MailImportConfigLimitExceededError,
  MailImportTargetVaultError,
  ImapConnectionError,
  MAIL_IMPORT_SECRET_MODULE_ID,
} from '../mail-import/index.js'
import type { IMailImportConfigStore, IMailImportStatusStore, IMailImportEngine, IImapClient, IMailCredentialResolver, IImportedMessageStore, ImapAccountConfig, MailImportConfig } from '../mail-import/index.js'
import type { IModuleSecretStore } from '../shared-secrets/index.js'

// --- Helper: API Error Response ---

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

/** Never send the password itself back to the client — it's write-only. */
function toPublicConfig(config: MailImportConfig) {
  return config
}

// --- MailImportRouteDependencies ---

export interface MailImportRouteDependencies {
  configStore: IMailImportConfigStore
  statusStore: IMailImportStatusStore
  secretStore: IModuleSecretStore
  importEngine: IMailImportEngine
  imapClient: IImapClient
  credentialResolver: IMailCredentialResolver
  importedStore: IImportedMessageStore
  /** Called after an account is removed, to drop what is cached for it (tokens). */
  onAccountRemoved?: (ownerId: string, configId: string) => void
  vaultRegistry: IVaultRegistry
  logger: ILogger
}

// --- Route Factory ---

export function createMailImportRoutes(deps: MailImportRouteDependencies): Hono {
  const { configStore, statusStore, secretStore, importEngine, imapClient, credentialResolver, importedStore, onAccountRemoved, vaultRegistry, logger } = deps
  const app = new Hono()

  /** The signed-in user, or the ready 401 response. */
  function requireSession(c: Context): { session: SessionContext } | { response: Response } {
    const session = c.get('session') as SessionContext | undefined
    if (!session) {
      return { response: c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401) }
    }
    return { session }
  }

  /** True when `vaultId` is a vault of this user. Unknown and foreign vaults look the same. */
  function ownsVault(userId: string, vaultId: string): boolean {
    return vaultRegistry.findById(vaultId)?.ownerId === userId
  }

  function targetVaultError(c: Context, vaultId: string): Response {
    return c.json(createApiError('VAULT_NOT_FOUND', `Vault not found: ${vaultId}`), 404)
  }

  function parseIds(c: Context): { ownerId: string; configId: string } | { response: Response } {
    const access = requireSession(c)
    if ('response' in access) return access
    const params = mailImportConfigIdParamSchema.safeParse({ configId: c.req.param('configId') })
    if (!params.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400) }
    }
    return { ownerId: access.session.userId, configId: params.data.configId }
  }

  /** Loads the account's config and credentials, or the ready error response. */
  async function loadAccount(ownerId: string, configId: string): Promise<{ config: MailImportConfig; account: ImapAccountConfig } | { response: Response }> {
    const config = await configStore.get(ownerId, configId)
    if (!config) {
      return { response: new Response(JSON.stringify(createApiError('MAIL_IMPORT_CONFIG_NOT_FOUND', `Mail-import config "${configId}" not found`)), { status: 404, headers: { 'Content-Type': 'application/json' } }) }
    }
    try {
      return { config, account: await credentialResolver.resolve(ownerId, config) }
    } catch (error) {
      if (error instanceof MailCredentialMissingError || error instanceof MailAuthExpiredError || error instanceof MailOAuthError) {
        return { response: new Response(JSON.stringify(createApiError(error.code, error.message)), { status: 409, headers: { 'Content-Type': 'application/json' } }) }
      }
      throw error
    }
  }

  function mapImapError(c: Context, error: unknown, fallback: string, ctx: { ownerId: string; configId: string }): Response {
    if (error instanceof ImapConnectionError) {
      return c.json(createApiError(error.code, error.message), 502)
    }
    logger.error(`${fallback} unexpectedly`, { ...ctx, message: error instanceof Error ? error.message : String(error) })
    return c.json(createApiError('INTERNAL_ERROR', fallback), 500)
  }

  // GET /mail-import — the user's accounts (no passwords)
  app.get('/mail-import', async (c: Context) => {
    const access = requireSession(c)
    if ('response' in access) return access.response
    const configs = await configStore.listByOwner(access.session.userId)
    return c.json({ configs: configs.map(toPublicConfig) }, 200)
  })

  // POST /mail-import — create an account
  app.post('/mail-import', async (c: Context) => {
    const access = requireSession(c)
    if ('response' in access) return access.response
    const ownerId = access.session.userId

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = createMailImportConfigSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    if (!ownsVault(ownerId, parsed.data.vaultId)) return targetVaultError(c, parsed.data.vaultId)

    try {
      const config = await configStore.create(ownerId, parsed.data)
      try {
        await secretStore.setSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, config.id, parsed.data.password)
      } catch (error) {
        // An account without a stored password could never sign in: do not leave it behind.
        await configStore.remove(ownerId, config.id).catch((removeError: unknown) => {
          logger.warn('Could not remove the mail-import account whose password was not stored', { ownerId, configId: config.id, reason: removeError instanceof Error ? removeError.message : String(removeError) })
        })
        const reason = error instanceof Error ? error.message : String(error)
        logger.error('Mail-import account not created: its password could not be stored', { ownerId, configId: config.id, reason })
        return c.json(createApiError('SECRET_STORE_FAILED', `The password could not be stored, the account was not created: ${reason}`), 500)
      }
      logger.info('Mail-import config created', { ownerId, vaultId: config.vaultId, configId: config.id })
      return c.json(toPublicConfig(config), 201)
    } catch (error) {
      if (error instanceof MailImportConfigLimitExceededError) {
        return c.json(createApiError(error.code, error.message), 409)
      }
      throw error
    }
  })

  // PATCH /mail-import/:configId — update an account
  app.patch('/mail-import/:configId', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const { ownerId, configId } = ids

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = updateMailImportConfigSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    if (parsed.data.vaultId !== undefined && !ownsVault(ownerId, parsed.data.vaultId)) {
      return targetVaultError(c, parsed.data.vaultId)
    }

    try {
      const existing = await configStore.get(ownerId, configId)
      if (!existing) {
        throw new MailImportConfigNotFoundError(ownerId, configId)
      }
      const { password, ...rest } = parsed.data
      const { host, port, secure, username } = rest
      const changesServer = (host !== undefined && host !== existing.host)
        || (port !== undefined && port !== existing.port)
        || (secure !== undefined && secure !== existing.secure)
        || (username !== undefined && username !== existing.username)
      if (existing.authKind === 'oauth' && (changesServer || password !== undefined)) {
        return c.json(createApiError('VALIDATION_ERROR', 'Server, port and sign-in of an OAuth account cannot be changed'), 400)
      }
      // The stored password belongs to the old server and sign-in: never let
      // it follow a changed host/port/TLS/user to a server of the caller's choice.
      if (changesServer && password === undefined) {
        return c.json(createApiError('MAIL_PASSWORD_REQUIRED', 'Changing server, port, encryption or username requires entering the password again'), 400)
      }
      // Password first: if this write fails, or an import runs in between, the
      // old server meets the new password (the caller's own), never the reverse.
      if (password !== undefined) {
        await secretStore.setSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, configId, password)
      }
      const config = await configStore.update(ownerId, configId, rest)
      return c.json(toPublicConfig(config), 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      throw error
    }
  })

  // DELETE /mail-import/:configId — remove an account
  app.delete('/mail-import/:configId', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const { ownerId, configId } = ids

    try {
      await configStore.remove(ownerId, configId)
      await secretStore.deleteSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, configId)
      await importedStore.clear(ownerId, configId)
      onAccountRemoved?.(ownerId, configId)
      logger.info('Mail-import config removed', { ownerId, configId })
      return c.body(null, 204)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      throw error
    }
  })

  // POST /mail-import/:configId/import-now — manual trigger
  app.post('/mail-import/:configId/import-now', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const { ownerId, configId } = ids

    try {
      const outcome = await importEngine.runOne(ownerId, configId)
      return c.json(outcome, 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      logger.error('Manual mail-import run failed unexpectedly', {
        ownerId, configId, message: error instanceof Error ? error.message : String(error),
      })
      return c.json(createApiError('INTERNAL_ERROR', 'Import failed'), 500)
    }
  })

  // GET /mail-import/:configId/mailbox-tree — folder picker: lists
  // the account's real IMAP mailbox paths, so the user can pick the exact
  // path instead of guessing hierarchy separators/prefixes (e.g. "000" vs
  // "INBOX.000" vs "INBOX/000").
  app.get('/mail-import/:configId/mailbox-tree', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const { ownerId, configId } = ids

    const loaded = await loadAccount(ownerId, configId)
    if ('response' in loaded) return loaded.response

    try {
      const tree = await imapClient.listMailboxTree(loaded.account)
      return c.json({ tree }, 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to list mailboxes', { ownerId, configId })
    }
  })

  // GET /mail-import/:configId/folders/messages — one page of a folder, newest first (read-only).
  app.get('/mail-import/:configId/folders/messages', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailListQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.ownerId, ids.configId)
    if ('response' in loaded) return loaded.response

    try {
      const page = await imapClient.listMessages(loaded.account, query.data.folder, {
        before: query.data.before, limit: query.data.limit, query: query.data.q,
      })
      const known = await importedStore.getAll(ids.ownerId, ids.configId)
      const messages = page.messages.map((m) => ({ ...m, imported: m.messageId !== '' && known.has(m.messageId) }))
      return c.json({ ...page, messages }, 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to list messages', ids)
    }
  })

  // GET /mail-import/:configId/folders/message — one message's content (read-only, never marks it read).
  app.get('/mail-import/:configId/folders/message', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailMessageQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.ownerId, ids.configId)
    if ('response' in loaded) return loaded.response

    try {
      const source = await imapClient.readMessageSource(loaded.account, query.data.folder, query.data.uid)
      return c.json(await parseMailDetail(source), 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to read message', ids)
    }
  })

  // GET /mail-import/:configId/folders/message/attachment — download one attachment.
  app.get('/mail-import/:configId/folders/message/attachment', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailAttachmentQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.ownerId, ids.configId)
    if ('response' in loaded) return loaded.response

    try {
      const source = await imapClient.readMessageSource(loaded.account, query.data.folder, query.data.uid)
      const attachment = await extractMailAttachment(source, query.data.index)
      if (!attachment) {
        return c.json(createApiError('ATTACHMENT_NOT_FOUND', 'Attachment not found'), 404)
      }
      // Always a download, never rendered inline: an attachment is untrusted content.
      const safeName = attachment.filename.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'attachment'
      return new Response(new Uint8Array(attachment.content), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch (error) {
      return mapImapError(c, error, 'Failed to read attachment', ids)
    }
  })

  // POST /mail-import/:configId/import — click-import selected mails of one folder
  app.post('/mail-import/:configId/import', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = mailImportSelectionSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }

    try {
      const { folder, uids, markSeen, force } = parsed.data
      const results = await importEngine.importMessages(ids.ownerId, ids.configId, folder, [...new Set(uids)], { markSeen, force })
      return c.json({ results }, 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      if (error instanceof MailCredentialMissingError || error instanceof MailAuthExpiredError || error instanceof MailOAuthError || error instanceof MailImportTargetVaultError) {
        return c.json(createApiError(error.code, error.message), 409)
      }
      return mapImapError(c, error, 'Failed to import messages', ids)
    }
  })

  // GET /mail-import/:configId/status — last run status
  app.get('/mail-import/:configId/status', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const { ownerId, configId } = ids

    const status = await statusStore.getStatus(ownerId, configId)
    return c.json(status ?? { configId, lastRunAt: null, lastResult: null, lastError: null, lastFoundCount: 0, lastImportedCount: 0 }, 200)
  })

  return app
}
