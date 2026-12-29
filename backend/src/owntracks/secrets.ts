// ─── OwnTracks — secret storage ──────────────────────────────────────────────

import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { IOwnTracksSecrets } from './types.js'

/** Module ID under which OwnTracks keeps its secret (`data/module-secrets/<userId>/owntracks/`). */
export const OWNTRACKS_SECRET_MODULE_ID = 'owntracks'
const TOKEN_HASH_ENTRY = 'token-hash'

/**
 * The token hash belongs to the user (scope id = user id) and is stored by the shared module secret store, not in the vault: the vault can travel
 * through Git Sync, and the vault keychain is open to every plugin.
 */
export function createOwnTracksSecrets(store: IModuleSecretStore): IOwnTracksSecrets {
  return {
    getTokenHash: (ownerId) => store.getSecret(ownerId, OWNTRACKS_SECRET_MODULE_ID, TOKEN_HASH_ENTRY),
    setTokenHash: (ownerId, hash) => store.setSecret(ownerId, OWNTRACKS_SECRET_MODULE_ID, TOKEN_HASH_ENTRY, hash),
    deleteTokenHash: (ownerId) => store.deleteSecret(ownerId, OWNTRACKS_SECRET_MODULE_ID, TOKEN_HASH_ENTRY),
  }
}
