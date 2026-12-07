// MailCredentialResolver — the one place that turns a stored mail account into
// connection credentials, so folder tree, listing and reading cannot drift on
// how an account authenticates.

import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { ImapAccountConfig } from './imap-client.js'
import type { MailImportConfig } from './types.js'
import { MailAuthExpiredError, MailCredentialMissingError } from './errors.js'
import type { IMailOAuthService } from './oauth/mail-oauth-service.js'

import { MAIL_IMPORT_SECRET_MODULE_ID } from './import-engine.js'

export interface IMailCredentialResolver {
  /** Credentials for `config`; throws {@link MailCredentialMissingError} when none are stored. */
  resolve(vaultId: string, config: MailImportConfig): Promise<ImapAccountConfig>
}

export class MailCredentialResolver implements IMailCredentialResolver {
  constructor(
    private readonly secretStore: IModuleSecretStore,
    /** Supplies access tokens for OAuth accounts; without it those accounts cannot connect. */
    private readonly oauth?: Pick<IMailOAuthService, 'getAccessToken'>,
  ) {}

  async resolve(vaultId: string, config: MailImportConfig): Promise<ImapAccountConfig> {
    if (config.authKind === 'oauth') {
      // The provider already refused this sign-in: do not ask again every interval.
      if (config.needsReauth) throw new MailAuthExpiredError()
      if (!this.oauth) throw new MailCredentialMissingError()
      const accessToken = await this.oauth.getAccessToken(vaultId, config)
      return { host: config.host, port: config.port, secure: config.secure, username: config.username, accessToken }
    }
    const password = await this.secretStore.getSecret(vaultId, MAIL_IMPORT_SECRET_MODULE_ID, config.id)
    if (password === null) throw new MailCredentialMissingError()
    return { host: config.host, port: config.port, secure: config.secure, username: config.username, password }
  }
}
