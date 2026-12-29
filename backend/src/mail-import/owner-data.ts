// MailImportOwnerData — what has to go (or stop) when a vault or a user is deleted.
// Accounts belong to a user and write into one of the user's vaults.

import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { IMailImportConfigStore } from './config-store.js'
import type { IMailImportStatusStore } from './status-store.js'
import type { IImportedMessageStore } from './imported-message-store.js'
import type { IMailOAuthProviderStore } from './oauth/provider-settings-store.js'
import { MAIL_IMPORT_SECRET_MODULE_ID } from './import-engine.js'

export interface IMailImportOwnerData {
  /** Switches off the accounts that wrote into a deleted vault (their other settings stay). */
  onVaultDeleted(vaultId: string): Promise<void>
  /** Removes accounts, sign-ins, import memory, status and OAuth apps of a deleted user. */
  onUserDeleted(userId: string): Promise<void>
}

export class MailImportOwnerData implements IMailImportOwnerData {
  constructor(
    private readonly configStore: IMailImportConfigStore,
    private readonly statusStore: IMailImportStatusStore,
    private readonly importedStore: IImportedMessageStore,
    private readonly oauthProviders: IMailOAuthProviderStore,
    private readonly secretStore: IListableModuleSecretStore,
    private readonly logger: ILogger,
  ) {}

  async onVaultDeleted(vaultId: string): Promise<void> {
    const disabled = await this.configStore.disableForVault(vaultId)
    if (disabled > 0) {
      this.logger.warn('Mail-import accounts switched off: their target vault was deleted', { vaultId, accounts: disabled })
    }
  }

  async onUserDeleted(userId: string): Promise<void> {
    const configs = await this.configStore.removeAllForOwner(userId)
    for (const config of configs) {
      await this.importedStore.clear(userId, config.id)
    }
    await this.statusStore.clearOwner(userId)
    await this.secretStore.deleteAll(userId, MAIL_IMPORT_SECRET_MODULE_ID)
    await this.oauthProviders.deleteAllForOwner(userId)
  }
}
