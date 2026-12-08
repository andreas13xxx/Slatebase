// CalendarOAuthProviderStore — the operator's OAuth app credentials per calendar provider.
// The client id is plain config (`data/calendar/oauth-providers.json`); the client secret lives in
// the encrypted ModuleSecretStore and is never returned.

import { join } from 'node:path'
import { JsonFileStore } from '../../shared/json-file-store.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import type { CalendarProviderId } from '../types.js'
import { isCalendarProvider } from './providers.js'

const SECRET_VAULT = '_server'
const SECRET_MODULE = 'calendar-oauth'

type ProviderFile = Partial<Record<CalendarProviderId, { clientId: string }>>

function parseProviderFile(value: unknown): ProviderFile | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const out: ProviderFile = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const clientId = (entry as { clientId?: unknown } | null)?.clientId
    if (isCalendarProvider(key) && typeof clientId === 'string') out[key] = { clientId }
  }
  return out
}

export interface CalendarOAuthProviderCredentials {
  clientId: string
  clientSecret: string
}

export interface CalendarOAuthProviderView {
  provider: CalendarProviderId
  clientId: string
  secretSet: boolean
}

export interface ICalendarOAuthProviderStore {
  /** Full credentials, or null when the operator has not set the provider up. */
  getCredentials(provider: CalendarProviderId): Promise<CalendarOAuthProviderCredentials | null>
  /** Non-secret view of one provider. */
  view(provider: CalendarProviderId): Promise<CalendarOAuthProviderView>
  /** Sets the client id; `clientSecret` undefined keeps the stored one. An empty clientId removes the provider. */
  set(provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<void>
}

export class CalendarOAuthProviderStore implements ICalendarOAuthProviderStore {
  private readonly store: JsonFileStore<ProviderFile>

  constructor(dataDir: string, private readonly secretStore: IModuleSecretStore) {
    this.store = new JsonFileStore<ProviderFile>(join(dataDir, 'calendar', 'oauth-providers.json'), {}, parseProviderFile)
  }

  async getCredentials(provider: CalendarProviderId): Promise<CalendarOAuthProviderCredentials | null> {
    const file = await this.store.read()
    const clientId = file[provider]?.clientId
    if (!clientId) return null
    const clientSecret = await this.secretStore.getSecret(SECRET_VAULT, SECRET_MODULE, provider)
    return clientSecret ? { clientId, clientSecret } : null
  }

  async view(provider: CalendarProviderId): Promise<CalendarOAuthProviderView> {
    const file = await this.store.read()
    const secret = await this.secretStore.getSecret(SECRET_VAULT, SECRET_MODULE, provider)
    return { provider, clientId: file[provider]?.clientId ?? '', secretSet: secret !== null && secret !== '' }
  }

  async set(provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<void> {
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
