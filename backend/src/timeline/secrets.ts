// ─── Timeline — secret storage ───────────────────────────────────────────────

import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { ITimelineSecrets } from './types.js'

/** Module ID under which the timeline keeps its secrets (`data/module-secrets/<vaultId>/timeline/`). */
export const TIMELINE_SECRET_MODULE_ID = 'timeline'
const GOOGLE_KEY_ENTRY = 'google-places-key'

/**
 * The Google Places key is stored encrypted by the shared module secret store, not in the vault keychain:
 * the keychain is open to every plugin of the vault, this entry is not.
 */
export function createTimelineSecrets(store: IModuleSecretStore): ITimelineSecrets {
  return {
    getGoogleKey: (vaultId) => store.getSecret(vaultId, TIMELINE_SECRET_MODULE_ID, GOOGLE_KEY_ENTRY),
    setGoogleKey: (vaultId, key) => store.setSecret(vaultId, TIMELINE_SECRET_MODULE_ID, GOOGLE_KEY_ENTRY, key),
    deleteGoogleKey: (vaultId) => store.deleteSecret(vaultId, TIMELINE_SECRET_MODULE_ID, GOOGLE_KEY_ENTRY),
  }
}
