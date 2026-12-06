// ImapClient — thin wrapper around imapflow for polling unseen messages.
//
// Dedup relies on the IMAP server's own \Seen flag rather than a locally
// tracked UID watermark: each run lists currently-unseen messages, and the
// caller marks a message \Seen only after successfully importing it (see
// MailImportEngine). A message that fails mid-import stays unseen and is
// retried on the next run; a message already marked \Seen is never fetched
// again.

import { ImapFlow, type ListTreeResponse } from 'imapflow'
import { ImapConnectionError } from './errors.js'

/**
 * Hard cap on a single fetched message's RFC822 source (25 MB). The whole
 * source is buffered in memory, and the engine isolates per-message failures,
 * so without this one oversized mail would OOM the single-instance process
 * before the catch could skip it. An over-cap message is left unseen (never
 * silently dropped) and re-checked — cheaply, size only — on the next run.
 */
export const MAX_MESSAGE_SIZE_BYTES = 25 * 1024 * 1024

/** Credentials for one IMAP account, without a specific mailbox selected. */
export interface ImapAccountConfig {
  host: string
  port: number
  secure: boolean
  username: string
  /** Password sign-in. Exactly one of `password` and `accessToken` is set. */
  password?: string | undefined
  /** OAuth sign-in (XOAUTH2). */
  accessToken?: string | undefined
}

export interface ImapConnectionConfig extends ImapAccountConfig {
  mailbox: string
}

export interface FetchedMessage {
  uid: number
  source: Buffer
}

/** One node of a mailbox folder tree, for building a folder picker. */
export interface MailboxTreeNode {
  /** Exact IMAP path to use as a mail-import config's `mailbox` value. */
  path: string
  /** Display name (last path segment). */
  name: string
  /** False for a folder the server reports as non-selectable (a pure container node). */
  selectable: boolean
  children: MailboxTreeNode[]
}

/**
 * imapflow raises nearly every server-rejected command (failed login, unknown
 * mailbox, ...) as a generic `Error('Command failed')`, with the server's
 * actual reason attached as `responseText` rather than in `.message`. Without
 * this, every failure surfaces as the meaningless "Command failed" and hides
 * the one piece of information (e.g. "Login failed", "Mailbox doesn't
 * exist") that would let anyone diagnose it.
 */
function describeImapError(error: unknown): string {
  if (error instanceof Error) {
    const responseText = (error as { responseText?: unknown }).responseText
    if (typeof responseText === 'string' && responseText.length > 0) {
      return responseText
    }
    return error.message
  }
  return String(error)
}

function toMailboxTreeNode(node: ListTreeResponse): MailboxTreeNode {
  return {
    path: node.path ?? '',
    name: node.name ?? node.path ?? '',
    selectable: !node.disabled,
    children: (node.folders ?? []).map(toMailboxTreeNode),
  }
}

/** One open, authenticated IMAP session against a single mailbox. */
export interface IImapConnection {
  /** UIDs of currently-unseen messages in the mailbox, ascending (oldest first). */
  listUnseenUids(): Promise<number[]>
  /** Fetches one message's raw RFC822 source by UID. */
  fetchMessage(uid: number): Promise<Buffer>
  /** Marks one message \Seen. Call only after it has been fully imported. */
  markAsRead(uid: number): Promise<void>
  /** Closes the mailbox lock and logs out. Always call in a `finally`. */
  close(): Promise<void>
}

/** One row of a mailbox listing: envelope data only, never the body. */
export interface MailSummary {
  uid: number
  subject: string
  /** Display form `"Name" <address>` or bare address; empty when the mail has no sender. */
  from: string
  /** ISO timestamp, or null when the server reports none. */
  date: string | null
  seen: boolean
  hasAttachment: boolean
  size: number
  /** RFC 5322 Message-ID from the envelope, empty when absent. */
  messageId: string
}

export interface MailListOptions {
  /** Only return messages with a UID below this one (cursor for the next page). */
  before?: number | undefined
  limit: number
  /** Free-text search over subject and sender. */
  query?: string | undefined
}

export interface MailListPage {
  messages: MailSummary[]
  /** UID to pass as `before` for the next page; null when this was the last page. */
  nextBefore: number | null
}

/** True when a bodyStructure tree contains an attachment part. */
export function structureHasAttachment(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const n = node as { disposition?: string; childNodes?: unknown[] }
  if (typeof n.disposition === 'string' && n.disposition.toLowerCase() === 'attachment') return true
  return Array.isArray(n.childNodes) && n.childNodes.some(structureHasAttachment)
}

function formatEnvelopeAddress(entry: { name?: string | undefined; address?: string | undefined } | undefined): string {
  if (!entry) return ''
  const address = entry.address ?? ''
  return entry.name ? `"${entry.name.replaceAll('"', '\\"')}" <${address}>` : address
}

export interface IImapClient {
  /**
   * One page of a mailbox, newest first. Opens the mailbox read-only and
   * never fetches bodies. Search and paging are done by UID.
   */
  listMessages(account: ImapAccountConfig, mailbox: string, options: MailListOptions): Promise<MailListPage>
  /**
   * Fetches one message's raw source without touching any flag (read-only
   * mailbox + BODY.PEEK semantics), so viewing a mail never marks it read.
   */
  readMessageSource(account: ImapAccountConfig, mailbox: string, uid: number): Promise<Buffer>
  /** Connects and authenticates, then opens `config.mailbox`. */
  connect(config: ImapConnectionConfig): Promise<IImapConnection>
  /**
   * Connects and authenticates, then returns the account's full mailbox
   * folder tree — lets a user pick the exact IMAP path instead of guessing
   * hierarchy separators/prefixes (e.g. "000" vs "INBOX.000" vs "INBOX/000").
   */
  listMailboxTree(account: ImapAccountConfig): Promise<MailboxTreeNode[]>
}

class ImapConnection implements IImapConnection {
  constructor(
    private readonly client: ImapFlow,
    private readonly lock: { release(): void },
  ) {}

  async listUnseenUids(): Promise<number[]> {
    // Deliberately not `search({ seen: false })`: verified against a real
    // account where the server's own STATUS command reported UNSEEN=2 (and a
    // direct FETCH confirmed neither message carried \Seen), yet SEARCH
    // UNSEEN still came back empty — a real-world server-side SEARCH
    // inconsistency, not a hypothetical one. Fetching FLAGS for every
    // message and filtering client-side never depends on the server
    // evaluating a SEARCH criterion correctly, only on it reporting flags
    // accurately (which STATUS and FETCH agreed on).
    try {
      const uids: number[] = []
      for await (const message of this.client.fetch('1:*', { uid: true, flags: true }, { uid: true })) {
        if (!message.flags?.has('\\Seen')) {
          uids.push(message.uid)
        }
      }
      uids.sort((a, b) => a - b)
      return uids
    } catch (error) {
      throw new ImapConnectionError(`Failed to list unseen messages: ${describeImapError(error)}`)
    }
  }

  async fetchMessage(uid: number): Promise<Buffer> {
    try {
      // Check the size BEFORE pulling the body, so an oversized message never
      // gets buffered into memory at all. `size` is cheap metadata the server
      // returns without transferring the body.
      const meta = await this.client.fetchOne(uid, { size: true }, { uid: true })
      if (meta && typeof meta.size === 'number' && meta.size > MAX_MESSAGE_SIZE_BYTES) {
        throw new ImapConnectionError(
          `Message ${uid} is ${meta.size} bytes, over the ${MAX_MESSAGE_SIZE_BYTES}-byte limit — skipped (left unseen)`,
        )
      }
      const message = await this.client.fetchOne(uid, { source: true }, { uid: true })
      if (!message || !message.source) {
        throw new Error(`Message ${uid} has no source`)
      }
      return message.source
    } catch (error) {
      if (error instanceof ImapConnectionError) throw error
      throw new ImapConnectionError(`Failed to fetch message ${uid}: ${describeImapError(error)}`)
    }
  }

  async markAsRead(uid: number): Promise<void> {
    try {
      await this.client.messageFlagsAdd([uid], ['\\Seen'], { uid: true })
    } catch (error) {
      throw new ImapConnectionError(`Failed to mark message ${uid} as read: ${describeImapError(error)}`)
    }
  }

  async close(): Promise<void> {
    try {
      this.lock.release()
    } finally {
      await this.client.logout().catch(() => { /* connection may already be closed */ })
    }
  }
}

export class ImapClient implements IImapClient {
  async connect(config: ImapConnectionConfig): Promise<IImapConnection> {
    const client = await this.connectAccount(config)

    let lock
    try {
      lock = await client.getMailboxLock(config.mailbox)
    } catch (error) {
      await client.logout().catch(() => { /* connection may already be closed */ })
      throw new ImapConnectionError(`Failed to open mailbox "${config.mailbox}": ${describeImapError(error)}`)
    }

    return new ImapConnection(client, lock)
  }

  async listMailboxTree(account: ImapAccountConfig): Promise<MailboxTreeNode[]> {
    const client = await this.connectAccount(account)
    try {
      const tree = await client.listTree()
      return (tree.folders ?? []).map(toMailboxTreeNode)
    } catch (error) {
      throw new ImapConnectionError(`Failed to list mailboxes: ${describeImapError(error)}`)
    } finally {
      await client.logout().catch(() => { /* connection may already be closed */ })
    }
  }

  async listMessages(account: ImapAccountConfig, mailbox: string, options: MailListOptions): Promise<MailListPage> {
    return this.withReadOnlyMailbox(account, mailbox, async (client) => {
      const query = options.query?.trim()
      const found = query
        ? await client.search({ or: [{ subject: query }, { from: query }] }, { uid: true })
        : await client.search({ all: true }, { uid: true })
      const all = (found || []).filter((uid) => options.before === undefined || uid < options.before)
      all.sort((a, b) => b - a)
      const pageUids = all.slice(0, options.limit)
      const nextBefore = all.length > options.limit ? (pageUids[pageUids.length - 1] ?? null) : null
      if (pageUids.length === 0) return { messages: [], nextBefore: null }

      const messages: MailSummary[] = []
      for await (const m of client.fetch(pageUids.join(','), { uid: true, envelope: true, flags: true, size: true, bodyStructure: true }, { uid: true })) {
        messages.push({
          uid: m.uid,
          subject: m.envelope?.subject ?? '',
          from: formatEnvelopeAddress(m.envelope?.from?.[0]),
          date: m.envelope?.date ? new Date(m.envelope.date).toISOString() : null,
          seen: m.flags?.has('\\Seen') ?? false,
          hasAttachment: structureHasAttachment(m.bodyStructure),
          size: m.size ?? 0,
          messageId: m.envelope?.messageId ?? '',
        })
      }
      messages.sort((a, b) => b.uid - a.uid)
      return { messages, nextBefore }
    }, 'list messages')
  }

  async readMessageSource(account: ImapAccountConfig, mailbox: string, uid: number): Promise<Buffer> {
    return this.withReadOnlyMailbox(account, mailbox, async (client) => {
      const meta = await client.fetchOne(uid, { size: true }, { uid: true })
      if (!meta) throw new ImapConnectionError(`Message ${uid} not found`)
      if (typeof meta.size === 'number' && meta.size > MAX_MESSAGE_SIZE_BYTES) {
        throw new ImapConnectionError(`Message ${uid} is ${meta.size} bytes, over the ${MAX_MESSAGE_SIZE_BYTES}-byte limit`)
      }
      const message = await client.fetchOne(uid, { source: true }, { uid: true })
      if (!message || !message.source) throw new ImapConnectionError(`Message ${uid} not found`)
      return message.source
    }, 'read message')
  }

  /** Connects, opens `mailbox` read-only, runs `fn`, always releases and logs out. */
  private async withReadOnlyMailbox<T>(
    account: ImapAccountConfig,
    mailbox: string,
    fn: (client: ImapFlow) => Promise<T>,
    what: string,
  ): Promise<T> {
    const client = await this.connectAccount(account)
    try {
      let lock
      try {
        lock = await client.getMailboxLock(mailbox, { readOnly: true })
      } catch (error) {
        throw new ImapConnectionError(`Failed to open mailbox "${mailbox}": ${describeImapError(error)}`)
      }
      try {
        return await fn(client)
      } catch (error) {
        if (error instanceof ImapConnectionError) throw error
        throw new ImapConnectionError(`Failed to ${what}: ${describeImapError(error)}`)
      } finally {
        lock.release()
      }
    } finally {
      await client.logout().catch(() => { /* connection may already be closed */ })
    }
  }

  private async connectAccount(account: ImapAccountConfig): Promise<ImapFlow> {
    const client = new ImapFlow({
      host: account.host,
      port: account.port,
      secure: account.secure,
      auth: account.accessToken !== undefined
        ? { user: account.username, accessToken: account.accessToken }
        : { user: account.username, pass: account.password ?? '' },
      logger: false,
    })

    try {
      await client.connect()
    } catch (error) {
      throw new ImapConnectionError(
        `Failed to connect to ${account.host}:${account.port}: ${describeImapError(error)}`,
      )
    }

    return client
  }
}
