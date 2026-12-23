// Tag Routes — renames a tag across a vault ("Rename" / "Move to…" in the Tags view)

import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { ITagRenameService } from '../link-index/index.js'
import { isValidTagName } from '../link-index/index.js'
import type { VaultChangePublisherDeps } from './vaultChangeEvents.js'
import { publishVaultChange } from './vaultChangeEvents.js'

/** Dependencies of the tag routes. */
export interface TagRouteDependencies {
  tagRenameService: ITagRenameService
  publisher: VaultChangePublisherDeps
  accessControl: IVaultAccessControl
  logger: ILogger
}

const MAX_TAG_LENGTH = 200

/** A tag name as typed: a leading `#` is tolerated and dropped. */
const tagNameSchema = z
  .string()
  .max(MAX_TAG_LENGTH)
  .transform((value) => value.trim().replace(/^#/, ''))
  .refine(isValidTagName, { message: 'Invalid tag name' })

const renameBodySchema = z
  .object({ from: tagNameSchema, to: tagNameSchema })
  .strict()
  .refine((body) => body.from !== body.to, { message: 'The new name equals the old one', path: ['to'] })

function apiError(code: string, message: string): { code: string; message: string; timestamp: string } {
  return { code, message, timestamp: new Date().toISOString() }
}

/**
 * Creates the tag routes:
 * - POST /vaults/:vaultId/tags/rename — rename a tag (and the tags nested under it) in every note.
 *   Needs write access (the default for a POST, see vault-authorization-middleware).
 *
 * @param deps - Route dependencies
 */
export function createTagRoutes(deps: TagRouteDependencies): Hono {
  const { tagRenameService, publisher, logger } = deps
  const app = new Hono()

  app.post('/vaults/:vaultId/tags/rename', async (c: Context): Promise<Response> => {
    const session = c.get('session') as SessionContext | undefined
    if (session === undefined) return c.json(apiError('UNAUTHORIZED', 'Not authenticated'), 401)
    const vaultId = c.req.param('vaultId') as string

    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.json(apiError('INVALID_BODY', 'Request body must be JSON'), 400)
    }
    const parsed = renameBodySchema.safeParse(raw)
    if (!parsed.success) {
      return c.json(apiError('INVALID_TAG', parsed.error.issues[0]?.message ?? 'Validation failed'), 400)
    }

    try {
      const result = await tagRenameService.renameTag(vaultId, parsed.data.from, parsed.data.to)
      for (const file of result.renamedFiles) {
        await publishVaultChange(publisher, c, vaultId, file.path, 'saved')
      }
      return c.json(result, 200)
    } catch (error) {
      logger.error('Tag rename failed', { vaultId, error: error instanceof Error ? error.message : String(error) })
      return c.json(apiError('INTERNAL_ERROR', 'Tag rename failed'), 500)
    }
  })

  return app
}
