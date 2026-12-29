// CalendarOAuthProviderStore — a user's own OAuth app credentials per calendar provider. Every
// user registers an app of their own, so nothing here is server-wide. The client id is plain
// config (`data/calendar/oauth-apps/<userId>.json`); the client secret lives in the encrypted
// ModuleSecretStore under (ownerId, 'calendar-oauth', provider) and is never returned.

import { join } from 'node:path'
import { KeyedJsonFileStore } from '../../shared/json-file-store.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import type { CalendarProviderId } from '../types.js'
import { CALENDAR_OAUTH_PROVIDER_DEFS, isCalendarProvider } from './providers.js'

/** Secret-store module id of the client secrets (entry id = provider). */
export const CALENDAR_OAUTH_APP_SECRET_MODULE_ID = 'calendar-oauth'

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
  /** Full credentials of the vault, or null when its owner has not set the provider up. */
  getCredentials(ownerId: string, provider: CalendarProviderId): Promise<CalendarOAuthProviderCredentials | null>
  /** Non-secret view of one provider of the vault. */
  view(ownerId: string, provider: CalendarProviderId): Promise<CalendarOAuthProviderView>
  /** Sets the client id; `clientSecret` undefined keeps the stored one. An empty clientId removes the provider. */
  set(ownerId: string, provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<void>
  /** Drops every credential of a deleted vault. */
  deleteAllForOwner(ownerId: string): Promise<void>
}

export class CalendarOAuthProviderStore implements ICalendarOAuthProviderStore {
  private readonly store: KeyedJsonFileStore<ProviderFile>

  constructor(dataDir: string, private readonly secretStore: IModuleSecretStore) {
    const baseDir = join(dataDir, 'calendar', 'oauth-apps')
    this.store = new KeyedJsonFileStore<ProviderFile>((ownerId) => join(baseDir, `${ownerId}.json`), {}, parseProviderFile)
  }

  async getCredentials(ownerId: string, provider: CalendarProviderId): Promise<CalendarOAuthProviderCredentials | null> {
    const file = await this.store.read(ownerId)
    const clientId = file[provider]?.clientId
    if (!clientId) return null
    const clientSecret = await this.secretStore.getSecret(ownerId, CALENDAR_OAUTH_APP_SECRET_MODULE_ID, provider)
    return clientSecret ? { clientId, clientSecret } : null
  }

  async view(ownerId: string, provider: CalendarProviderId): Promise<CalendarOAuthProviderView> {
    const file = await this.store.read(ownerId)
    const secret = await this.secretStore.getSecret(ownerId, CALENDAR_OAUTH_APP_SECRET_MODULE_ID, provider)
    return { provider, clientId: file[provider]?.clientId ?? '', secretSet: secret !== null && secret !== '' }
  }

  async set(ownerId: string, provider: CalendarProviderId, clientId: string, clientSecret?: string): Promise<void> {
    if (clientId === '') {
      await this.store.mutate(ownerId, (current) => {
        const next = { ...current }
        delete next[provider]
        return next
      })
      await this.secretStore.deleteSecret(ownerId, CALENDAR_OAUTH_APP_SECRET_MODULE_ID, provider)
      return
    }
    if (clientSecret !== undefined && clientSecret !== '') {
      await this.secretStore.setSecret(ownerId, CALENDAR_OAUTH_APP_SECRET_MODULE_ID, provider, clientSecret)
    }
    await this.store.mutate(ownerId, (current) => ({ ...current, [provider]: { clientId } }))
  }

  async deleteAllForOwner(ownerId: string): Promise<void> {
    await this.store.write(ownerId, {})
    for (const provider of Object.keys(CALENDAR_OAUTH_PROVIDER_DEFS)) {
      await this.secretStore.deleteSecret(ownerId, CALENDAR_OAUTH_APP_SECRET_MODULE_ID, provider)
    }
  }
}
