// OwnTracksOwnerData — what has to go (or stop) when a vault or a user is deleted.
// The feed belongs to a user and writes into one of the user's vaults.

import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import { OWNTRACKS_SECRET_MODULE_ID } from './secrets.js'
import type { IOwnTracksConfigStore } from './types.js'

export interface IOwnTracksOwnerData {
  /** Takes the target vault away from users who chose the deleted vault (their other settings and the token stay). */
  onVaultDeleted(vaultId: string): Promise<void>
  /** Removes settings and token of a deleted user. */
  onUserDeleted(userId: string): Promise<void>
}

export class OwnTracksOwnerData implements IOwnTracksOwnerData {
  constructor(
    private readonly config: IOwnTracksConfigStore,
    private readonly secretStore: IListableModuleSecretStore,
    private readonly logger: ILogger,
  ) {}

  async onVaultDeleted(vaultId: string): Promise<void> {
    const cleared = await this.config.clearVault(vaultId)
    if (cleared > 0) {
      this.logger.warn('OwnTracks target vault removed from the settings: the vault was deleted', { vaultId, users: cleared })
    }
  }

  async onUserDeleted(userId: string): Promise<void> {
    await this.config.removeOwner(userId)
    await this.secretStore.deleteAll(userId, OWNTRACKS_SECRET_MODULE_ID)
  }
}
