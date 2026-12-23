/**
 * TagRenameService — renames a tag across a vault ("Rename" / "Move to…" in the
 * Tags view). The tag and every tag nested under it change in all notes, inline
 * and in the frontmatter `tags` property.
 *
 * Candidate notes come from the link index (the files that carry the tag);
 * each is rewritten through `IVaultService.saveFile`, the same atomic path any
 * save takes, so the old text lands in the file's version history. Moving a tag
 * is a rename to a new parent, so one operation serves both.
 */
import type { ILogger } from '../logger/index.js'
import type { IVaultService } from '../business/index.js'
import type { ILinkIndex } from './types.js'
import { renameTagInContent } from './tag-rename.js'

/** What a rename did to one note. */
export interface TagRenameFileResult {
  path: string
  replacements: number
}

/** A note the rename could not rewrite. */
export interface TagRenameFailure {
  path: string
  reason: string
}

/** Outcome of renaming a tag across a vault. */
export interface TagRenameResult {
  renamedFiles: TagRenameFileResult[]
  failedFiles: TagRenameFailure[]
}

/** Renames tags across a vault. */
export interface ITagRenameService {
  /**
   * Renames `from` to `to` (nested tags follow) in every note of the vault.
   *
   * @param vaultId - The vault
   * @param from - Tag to rename, without `#`
   * @param to - New name, without `#`
   */
  renameTag(vaultId: string, from: string, to: string): Promise<TagRenameResult>
}

/** Collaborators of {@link TagRenameService}. */
export interface TagRenameDependencies {
  vaultService: IVaultService
  getLinkIndex: (vaultId: string) => ILinkIndex | undefined
  /** Called after each rewritten note so the index, activity log and clients follow. */
  onFileSaved: (vaultId: string, filePath: string, content: string) => void | Promise<void>
  logger: ILogger
}

export class TagRenameService implements ITagRenameService {
  constructor(private readonly deps: TagRenameDependencies) {}

  async renameTag(vaultId: string, from: string, to: string): Promise<TagRenameResult> {
    const { vaultService, logger } = this.deps
    const result: TagRenameResult = { renamedFiles: [], failedFiles: [] }
    const linkIndex = this.deps.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      logger.warn('Tag rename skipped: vault has no link index', { vaultId, from, to })
      return result
    }
    if (!linkIndex.isReady()) await linkIndex.rebuild()

    for (const path of this.filesWithTag(linkIndex, from)) {
      try {
        const file = await vaultService.getFileContent(vaultId, path)
        if (file.isBinary) continue
        const rewritten = renameTagInContent(file.content, from, to)
        if (rewritten === null) continue
        await vaultService.saveFile(vaultId, path, rewritten.content)
        await this.deps.onFileSaved(vaultId, path, rewritten.content)
        result.renamedFiles.push({ path, replacements: rewritten.count })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        logger.warn('Tag rename failed for file', { vaultId, path, from, to, error: reason })
        result.failedFiles.push({ path, reason })
      }
    }
    return result
  }

  /** Files whose tags include `from` or a tag nested under it (case-insensitive). */
  private filesWithTag(linkIndex: ILinkIndex, from: string): string[] {
    const prefix = from.toLowerCase()
    const files = new Set<string>()
    for (const edge of linkIndex.getGraph({ includeTags: true }).edges) {
      if (edge.type !== 'tag') continue
      const name = edge.target.slice('tag:'.length).toLowerCase()
      if (name === prefix || name.startsWith(`${prefix}/`)) files.add(edge.source)
    }
    return [...files]
  }
}
