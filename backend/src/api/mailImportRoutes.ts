// Mail-Import Routes — Route module for per-vault IMAP mail-import configuration

import type { Context } from 'hono'
import { Hono } from 'hono'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import {
  createMailImportConfigSchema,
  updateMailImportConfigSchema,
  mailImportVaultIdParamSchema,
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
  onAccountRemoved?: (vaultId: string, configId: string) => void
  accessControl: IVaultAccessControl
  vaultRegistry: IVaultRegistry
  logger: ILogger
}

// --- Route Factory ---

export function createMailImportRoutes(deps: MailImportRouteDependencies): Hono {
  const { configStore, statusStore, secretStore, importEngine, imapClient, credentialResolver, importedStore, onAccountRemoved, vaultRegistry, logger } = deps
  const app = new Hono()

  // Access-level enforcement happens in vault-authorization-middleware before
  // the handler runs; this only guards against a missing session and an
  // unknown vault (the latter needed by handlers before issuing 404s of their own).
  function requireVaultContext(c: Context, vaultId: string): { session: SessionContext } | { response: Response } {
    const session = c.get('session') as SessionContext | undefined
    if (!session) {
      return { response: c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401) }
    }

    const entry = vaultRegistry.findById(vaultId)
    if (!entry) {
      return { response: c.json(createApiError('VAULT_NOT_FOUND', `Vault not found: ${vaultId}`), 404) }
    }

    return { session }
  }

  function parseIds(c: Context): { vaultId: string; configId: string } | { response: Response } {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400) }
    }
    const access = requireVaultContext(c, params.data.vaultId)
    if ('response' in access) return access
    return params.data
  }

  /** Loads the account's config and credentials, or the ready error response. */
  async function loadAccount(vaultId: string, configId: string): Promise<{ config: MailImportConfig; account: ImapAccountConfig } | { response: Response }> {
    const config = await configStore.get(vaultId, configId)
    if (!config) {
      return { response: new Response(JSON.stringify(createApiError('MAIL_IMPORT_CONFIG_NOT_FOUND', `Mail-import config "${configId}" not found for vault "${vaultId}"`)), { status: 404, headers: { 'Content-Type': 'application/json' } }) }
    }
    try {
      return { config, account: await credentialResolver.resolve(vaultId, config) }
    } catch (error) {
      if (error instanceof MailCredentialMissingError || error instanceof MailAuthExpiredError || error instanceof MailOAuthError) {
        return { response: new Response(JSON.stringify(createApiError(error.code, error.message)), { status: 409, headers: { 'Content-Type': 'application/json' } }) }
      }
      throw error
    }
  }

  function mapImapError(c: Context, error: unknown, fallback: string, ctx: { vaultId: string; configId: string }): Response {
    if (error instanceof ImapConnectionError) {
      return c.json(createApiError(error.code, error.message), 502)
    }
    logger.error(`${fallback} unexpectedly`, { ...ctx, message: error instanceof Error ? error.message : String(error) })
    return c.json(createApiError('INTERNAL_ERROR', fallback), 500)
  }

  // GET /vaults/:vaultId/mail-import — list configs (no passwords)
  app.get('/vaults/:vaultId/mail-import', async (c: Context) => {
    const params = mailImportVaultIdParamSchema.safeParse({ vaultId: c.req.param('vaultId') })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

    const configs = await configStore.listByVault(vaultId)
    return c.json({ configs: configs.map(toPublicConfig) }, 200)
  })

  // POST /vaults/:vaultId/mail-import — create a config
  app.post('/vaults/:vaultId/mail-import', async (c: Context) => {
    const params = mailImportVaultIdParamSchema.safeParse({ vaultId: c.req.param('vaultId') })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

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

    try {
      const config = await configStore.create(vaultId, parsed.data)
      await secretStore.setSecret(vaultId, MAIL_IMPORT_SECRET_MODULE_ID, config.id, parsed.data.password)
      logger.info('Mail-import config created', { vaultId, configId: config.id })
      return c.json(toPublicConfig(config), 201)
    } catch (error) {
      if (error instanceof MailImportConfigLimitExceededError) {
        return c.json(createApiError(error.code, error.message), 409)
      }
      throw error
    }
  })

  // PATCH /vaults/:vaultId/mail-import/:configId — update a config
  app.patch('/vaults/:vaultId/mail-import/:configId', async (c: Context) => {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId, configId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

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

    try {
      const existing = await configStore.get(vaultId, configId)
      if (!existing) {
        throw new MailImportConfigNotFoundError(vaultId, configId)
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
        await secretStore.setSecret(vaultId, MAIL_IMPORT_SECRET_MODULE_ID, configId, password)
      }
      const config = await configStore.update(vaultId, configId, rest)
      return c.json(toPublicConfig(config), 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      throw error
    }
  })

  // DELETE /vaults/:vaultId/mail-import/:configId — remove a config
  app.delete('/vaults/:vaultId/mail-import/:configId', async (c: Context) => {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId, configId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

    try {
      await configStore.remove(vaultId, configId)
      await secretStore.deleteSecret(vaultId, MAIL_IMPORT_SECRET_MODULE_ID, configId)
      await importedStore.clear(vaultId, configId)
      onAccountRemoved?.(vaultId, configId)
      logger.info('Mail-import config removed', { vaultId, configId })
      return c.body(null, 204)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      throw error
    }
  })

  // POST /vaults/:vaultId/mail-import/:configId/import-now — manual trigger
  app.post('/vaults/:vaultId/mail-import/:configId/import-now', async (c: Context) => {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId, configId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

    try {
      const outcome = await importEngine.runOne(vaultId, configId)
      return c.json(outcome, 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      logger.error('Manual mail-import run failed unexpectedly', {
        vaultId, configId, message: error instanceof Error ? error.message : String(error),
      })
      return c.json(createApiError('INTERNAL_ERROR', 'Import failed'), 500)
    }
  })

  // GET /vaults/:vaultId/mail-import/:configId/mailbox-tree — folder picker: lists
  // the account's real IMAP mailbox paths, so the user can pick the exact
  // path instead of guessing hierarchy separators/prefixes (e.g. "000" vs
  // "INBOX.000" vs "INBOX/000").
  app.get('/vaults/:vaultId/mail-import/:configId/mailbox-tree', async (c: Context) => {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId, configId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

    const loaded = await loadAccount(vaultId, configId)
    if ('response' in loaded) return loaded.response

    try {
      const tree = await imapClient.listMailboxTree(loaded.account)
      return c.json({ tree }, 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to list mailboxes', { vaultId, configId })
    }
  })

  // GET .../:configId/folders/messages — one page of a folder, newest first (read-only).
  app.get('/vaults/:vaultId/mail-import/:configId/folders/messages', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailListQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.vaultId, ids.configId)
    if ('response' in loaded) return loaded.response

    try {
      const page = await imapClient.listMessages(loaded.account, query.data.folder, {
        before: query.data.before, limit: query.data.limit, query: query.data.q,
      })
      const known = await importedStore.getAll(ids.vaultId, ids.configId)
      const messages = page.messages.map((m) => ({ ...m, imported: m.messageId !== '' && known.has(m.messageId) }))
      return c.json({ ...page, messages }, 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to list messages', ids)
    }
  })

  // GET .../:configId/folders/message — one message's content (read-only, never marks it read).
  app.get('/vaults/:vaultId/mail-import/:configId/folders/message', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailMessageQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.vaultId, ids.configId)
    if ('response' in loaded) return loaded.response

    try {
      const source = await imapClient.readMessageSource(loaded.account, query.data.folder, query.data.uid)
      return c.json(await parseMailDetail(source), 200)
    } catch (error) {
      return mapImapError(c, error, 'Failed to read message', ids)
    }
  })

  // GET .../:configId/folders/message/attachment — download one attachment.
  app.get('/vaults/:vaultId/mail-import/:configId/folders/message/attachment', async (c: Context) => {
    const ids = parseIds(c)
    if ('response' in ids) return ids.response
    const query = mailAttachmentQuerySchema.safeParse(c.req.query())
    if (!query.success) {
      return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const loaded = await loadAccount(ids.vaultId, ids.configId)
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

  // POST /vaults/:vaultId/mail-import/:configId/import — click-import selected mails of one folder
  app.post('/vaults/:vaultId/mail-import/:configId/import', async (c: Context) => {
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
      const results = await importEngine.importMessages(ids.vaultId, ids.configId, folder, [...new Set(uids)], { markSeen, force })
      return c.json({ results }, 200)
    } catch (error) {
      if (error instanceof MailImportConfigNotFoundError) {
        return c.json(createApiError(error.code, error.message), 404)
      }
      if (error instanceof MailCredentialMissingError || error instanceof MailAuthExpiredError || error instanceof MailOAuthError) {
        return c.json(createApiError(error.code, error.message), 409)
      }
      return mapImapError(c, error, 'Failed to import messages', ids)
    }
  })

  // GET /vaults/:vaultId/mail-import/:configId/status — last run status
  app.get('/vaults/:vaultId/mail-import/:configId/status', async (c: Context) => {
    const params = mailImportConfigIdParamSchema.safeParse({
      vaultId: c.req.param('vaultId'),
      configId: c.req.param('configId'),
    })
    if (!params.success) {
      return c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Invalid parameters'), 400)
    }
    const { vaultId, configId } = params.data

    const access = requireVaultContext(c, vaultId)
    if ('response' in access) return access.response

    const status = await statusStore.getStatus(vaultId, configId)
    return c.json(status ?? { configId, lastRunAt: null, lastResult: null, lastError: null, lastFoundCount: 0, lastImportedCount: 0 }, 200)
  })

  return app
}
