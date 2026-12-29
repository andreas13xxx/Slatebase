// WhatsAppOwnerData — what has to go (or stop) when a vault or a user is deleted.
// The link belongs to a user and writes into one of the user's vaults.

import type { ILogger } from '../logger/index.js'
import type { IWhatsAppConfigStore } from './types.js'

export interface IWhatsAppOwnerData {
  /** Takes the target vault away from users who chose the deleted vault (link and chats stay). */
  onVaultDeleted(vaultId: string): Promise<void>
  /** Unlinks and removes everything of a deleted user. */
  onUserDeleted(userId: string): Promise<void>
}

export class WhatsAppOwnerData implements IWhatsAppOwnerData {
  constructor(
    private readonly config: IWhatsAppConfigStore,
    private readonly removeUser: (userId: string) => Promise<void>,
    private readonly logger: ILogger,
  ) {}

  async onVaultDeleted(vaultId: string): Promise<void> {
    const cleared = await this.config.clearVault(vaultId)
    if (cleared > 0) {
      this.logger.warn('WhatsApp target vault removed from the settings: the vault was deleted', { vaultId, users: cleared })
    }
  }

  async onUserDeleted(userId: string): Promise<void> {
    await this.removeUser(userId)
    await this.config.removeOwner(userId)
  }
}
