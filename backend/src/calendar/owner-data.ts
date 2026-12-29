// CalendarOwnerData — what has to go when a user is deleted. Calendar accounts belong to the
// user, not to a vault, so a deleted vault leaves them alone.

import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { ICalendarAccountStore } from './account-store.js'
import type { ICalendarOAuthProviderStore } from './oauth/provider-settings-store.js'
import { CALENDAR_SECRET_MODULE_ID } from './oauth/providers.js'

export interface ICalendarOwnerData {
  /** Removes accounts, stored sign-ins and OAuth apps of a deleted user. */
  onUserDeleted(userId: string): Promise<void>
}

export class CalendarOwnerData implements ICalendarOwnerData {
  constructor(
    private readonly accounts: ICalendarAccountStore,
    private readonly oauthProviders: ICalendarOAuthProviderStore,
    private readonly secretStore: IListableModuleSecretStore,
  ) {}

  async onUserDeleted(userId: string): Promise<void> {
    await this.accounts.deleteAllForOwner(userId)
    await this.secretStore.deleteAll(userId, CALENDAR_SECRET_MODULE_ID)
    await this.oauthProviders.deleteAllForOwner(userId)
  }
}
