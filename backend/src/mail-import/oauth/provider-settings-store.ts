// MailOAuthProviderStore — the operator's OAuth app credentials per provider.
// The client id is plain config (`data/mail-import/oauth-providers.json`); the
// client secret lives in the encrypted ModuleSecretStore and is never returned.

import { join } from 'node:path'
import { JsonFileStore } from '../../shared/json-file-store.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import type { MailOAuthProvider } from './providers.js'

const SECRET_VAULT = '_server'
const SECRET_MODULE = 'mail-oauth'

type ProviderFile = Partial<Record<MailOAuthProvider, { clientId: string }>>

function parseProviderFile(value: unknown): ProviderFile | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const out: ProviderFile = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const clientId = (entry as { clientId?: unknown } | null)?.clientId
    if ((key === 'google' || key === 'microsoft') && typeof clientId === 'string') out[key] = { clientId }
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
  /** Full credentials, or null when the operator has not set the provider up. */
  getCredentials(provider: MailOAuthProvider): Promise<MailOAuthProviderCredentials | null>
  /** Non-secret view of one provider. */
  view(provider: MailOAuthProvider): Promise<MailOAuthProviderView>
  /** Sets the client id; `clientSecret` undefined keeps the stored one. An empty clientId removes the provider. */
  set(provider: MailOAuthProvider, clientId: string, clientSecret?: string): Promise<void>
}

export class MailOAuthProviderStore implements IMailOAuthProviderStore {
  private readonly store: JsonFileStore<ProviderFile>

  constructor(dataDir: string, private readonly secretStore: IModuleSecretStore) {
    this.store = new JsonFileStore<ProviderFile>(join(dataDir, 'mail-import', 'oauth-providers.json'), {}, parseProviderFile)
  }

  async getCredentials(provider: MailOAuthProvider): Promise<MailOAuthProviderCredentials | null> {
    const file = await this.store.read()
    const clientId = file[provider]?.clientId
    if (!clientId) return null
    const clientSecret = await this.secretStore.getSecret(SECRET_VAULT, SECRET_MODULE, provider)
    return clientSecret ? { clientId, clientSecret } : null
  }

  async view(provider: MailOAuthProvider): Promise<MailOAuthProviderView> {
    const file = await this.store.read()
    const secret = await this.secretStore.getSecret(SECRET_VAULT, SECRET_MODULE, provider)
    return { provider, clientId: file[provider]?.clientId ?? '', secretSet: secret !== null && secret !== '' }
  }

  async set(provider: MailOAuthProvider, clientId: string, clientSecret?: string): Promise<void> {
    if (clientId === '') {
      await this.store.mutate((current) => {
        const next = { ...current }
        delete next[provider]
        return next
      })
      await this.secretStore.deleteSecret(SECRET_VAULT, SECRET_MODULE, provider)
      return
    }
    if (clientSecret !== undefined && clientSecret !== '') {
      await this.secretStore.setSecret(SECRET_VAULT, SECRET_MODULE, provider, clientSecret)
    }
    await this.store.mutate((current) => ({ ...current, [provider]: { clientId } }))
  }
}
