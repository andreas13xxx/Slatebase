// MailOAuthProviderStore — a vault's own OAuth app credentials per mail provider. Every vault owner
// registers an app of their own, so nothing here is server-wide. The client id is plain config
// (`data/mail-import/oauth-apps/<vaultId>.json`); the client secret lives in the encrypted
// ModuleSecretStore under (vaultId, 'mail-oauth', provider) and is never returned.

import { join } from 'node:path'
import { KeyedJsonFileStore } from '../../shared/json-file-store.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import { MAIL_OAUTH_PROVIDERS, isMailOAuthProvider, type MailOAuthProvider } from './providers.js'

/** Secret-store module id of the client secrets (entry id = provider). */
export const MAIL_OAUTH_APP_SECRET_MODULE_ID = 'mail-oauth'

type ProviderFile = Partial<Record<MailOAuthProvider, { clientId: string }>>

function parseProviderFile(value: unknown): ProviderFile | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const out: ProviderFile = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const clientId = (entry as { clientId?: unknown } | null)?.clientId
    if (isMailOAuthProvider(key) && typeof clientId === 'string') out[key] = { clientId }
  }
  return out
}

export interface MailOAuthProviderCredentials {
  clientId: string
  clientSecret: string
}

export interface MailOAuthProviderView {
  provider: MailOAuthProvider
  clientId: string
  secretSet: boolean
}

export interface IMailOAuthProviderStore {
  /** Full credentials of the vault, or null when its owner has not set the provider up. */
  getCredentials(vaultId: string, provider: MailOAuthProvider): Promise<MailOAuthProviderCredentials | null>
  /** Non-secret view of one provider of the vault. */
  view(vaultId: string, provider: MailOAuthProvider): Promise<MailOAuthProviderView>
  /** Sets the client id; `clientSecret` undefined keeps the stored one. An empty clientId removes the provider. */
  set(vaultId: string, provider: MailOAuthProvider, clientId: string, clientSecret?: string): Promise<void>
  /** Drops every credential of a deleted vault. */
  deleteAllForVault(vaultId: string): Promise<void>
}

export class MailOAuthProviderStore implements IMailOAuthProviderStore {
  private readonly store: KeyedJsonFileStore<ProviderFile>

  constructor(dataDir: string, private readonly secretStore: IModuleSecretStore) {
    const baseDir = join(dataDir, 'mail-import', 'oauth-apps')
    this.store = new KeyedJsonFileStore<ProviderFile>((vaultId) => join(baseDir, `${vaultId}.json`), {}, parseProviderFile)
  }

  async getCredentials(vaultId: string, provider: MailOAuthProvider): Promise<MailOAuthProviderCredentials | null> {
    const file = await this.store.read(vaultId)
    const clientId = file[provider]?.clientId
    if (!clientId) return null
    const clientSecret = await this.secretStore.getSecret(vaultId, MAIL_OAUTH_APP_SECRET_MODULE_ID, provider)
    return clientSecret ? { clientId, clientSecret } : null
  }

  async view(vaultId: string, provider: MailOAuthProvider): Promise<MailOAuthProviderView> {
    const file = await this.store.read(vaultId)
    const secret = await this.secretStore.getSecret(vaultId, MAIL_OAUTH_APP_SECRET_MODULE_ID, provider)
    return { provider, clientId: file[provider]?.clientId ?? '', secretSet: secret !== null && secret !== '' }
  }

  async set(vaultId: string, provider: MailOAuthProvider, clientId: string, clientSecret?: string): Promise<void> {
    if (clientId === '') {
      await this.store.mutate(vaultId, (current) => {
        const next = { ...current }
        delete next[provider]
        return next
      })
      await this.secretStore.deleteSecret(vaultId, MAIL_OAUTH_APP_SECRET_MODULE_ID, provider)
      return
    }
    if (clientSecret !== undefined && clientSecret !== '') {
      await this.secretStore.setSecret(vaultId, MAIL_OAUTH_APP_SECRET_MODULE_ID, provider, clientSecret)
    }
    await this.store.mutate(vaultId, (current) => ({ ...current, [provider]: { clientId } }))
  }

  async deleteAllForVault(vaultId: string): Promise<void> {
    await this.store.write(vaultId, {})
    for (const provider of MAIL_OAUTH_PROVIDERS) {
      await this.secretStore.deleteSecret(vaultId, MAIL_OAUTH_APP_SECRET_MODULE_ID, provider)
    }
  }
}
