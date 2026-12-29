// Mail-Import Validation — Zod schemas

import { z } from 'zod'

const targetFolderSchema = z.string().max(1024, 'targetFolder too long').refine(
  (val) => !val.includes('\0'),
  { message: 'targetFolder contains invalid characters' },
)

export const createMailImportConfigSchema = z.object({
  /** Vault the notes are written into; must belong to the caller. */
  vaultId: z.string().min(1, 'vaultId must not be empty').max(64),
  name: z.string().min(1, 'name must not be empty').max(128, 'name too long'),
  host: z.string().min(1, 'host must not be empty').max(255, 'host too long'),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: z.string().min(1, 'username must not be empty').max(255, 'username too long'),
  password: z.string().min(1, 'password must not be empty').max(10_000, 'password too long'),
  mailbox: z.string().min(1).max(255).optional().default('INBOX'),
  targetFolder: targetFolderSchema.optional().default(''),
  intervalMinutes: z.number().int().min(1).max(1440),
  enabled: z.boolean().optional().default(true),
})
export type CreateMailImportConfigInput = z.infer<typeof createMailImportConfigSchema>

export const updateMailImportConfigSchema = z.object({
  vaultId: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(128).optional(),
  host: z.string().min(1).max(255).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  username: z.string().min(1).max(255).optional(),
  password: z.string().min(1).max(10_000).optional(),
  mailbox: z.string().min(1).max(255).optional(),
  targetFolder: targetFolderSchema.optional(),
  intervalMinutes: z.number().int().min(1).max(1440).optional(),
  enabled: z.boolean().optional(),
})
export type UpdateMailImportConfigInput = z.infer<typeof updateMailImportConfigSchema>

export const mailImportConfigIdParamSchema = z.object({
  configId: z.string().min(1, 'configId must not be empty'),
})

const folderPathSchema = z.string().min(1, 'folder must not be empty').max(1024, 'folder too long').refine(
  (val) => !val.includes('\0'),
  { message: 'folder contains invalid characters' },
)

const uidSchema = z.coerce.number().int().min(1).max(4_294_967_295)

export const mailListQuerySchema = z.object({
  folder: folderPathSchema,
  before: uidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  q: z.string().max(200, 'q too long').optional(),
})

export const mailMessageQuerySchema = z.object({
  folder: folderPathSchema,
  uid: uidSchema,
})

export const mailAttachmentQuerySchema = mailMessageQuerySchema.extend({
  index: z.coerce.number().int().min(0).max(999),
})

export const mailImportSelectionSchema = z.object({
  folder: folderPathSchema,
  uids: z.array(z.number().int().min(1).max(4_294_967_295)).min(1).max(50),
  markSeen: z.boolean().optional().default(false),
  force: z.boolean().optional().default(false),
})
