// TimelineOwnerData — what has to go (or stop) when a vault or a user is deleted.
// The timeline belongs to a user and writes into one of the user's vaults.

import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import { TIMELINE_SECRET_MODULE_ID } from './secrets.js'
import type { ITimelineConfigStore } from './types.js'

export interface ITimelineOwnerData {
  /** Takes the target vault away from users who chose the deleted vault (their other settings stay). */
  onVaultDeleted(vaultId: string): Promise<void>
  /** Removes settings and the Google key of a deleted user. */
  onUserDeleted(userId: string): Promise<void>
}

export class TimelineOwnerData implements ITimelineOwnerData {
  constructor(
    private readonly config: ITimelineConfigStore,
    private readonly secretStore: IListableModuleSecretStore,
    private readonly logger: ILogger,
  ) {}

  async onVaultDeleted(vaultId: string): Promise<void> {
    const cleared = await this.config.clearVault(vaultId)
    if (cleared > 0) {
      this.logger.warn('Timeline target vault removed from the settings: the vault was deleted', { vaultId, users: cleared })
    }
  }

  async onUserDeleted(userId: string): Promise<void> {
    await this.config.removeOwner(userId)
    await this.secretStore.deleteAll(userId, TIMELINE_SECRET_MODULE_ID)
  }
}
