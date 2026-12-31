/**
 * Welcome Vault module.
 *
 * Provides a service that creates pre-populated vaults with tutorial content
 * for newly created users. Implements a strict never-throw guarantee — all
 * errors are caught and logged internally.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IVaultService } from '../business/index.js'
import type { WelcomeVaultConfig, WelcomeVaultLanguage } from './types.js'

// --- Interface ---

/**
 * Result of a welcome vault creation attempt.
 * Contains vault metadata needed for post-creation hooks (e.g. link index rebuild).
 */
export interface WelcomeVaultResult {
  vaultId: string
  storagePath: string
  vaultName: string
  /**
   * Set when the template could not be copied completely. The vault is kept anyway (never deleted);
   * `missingFiles` is null when the number is unknown (template folder missing or unreadable).
   */
  incomplete?: WelcomeVaultIncomplete
}

/** Why a welcome vault lacks template files. */
export interface WelcomeVaultIncomplete {
  missingFiles: number | null
  /** The concrete cause, e.g. the first file error. */
  reason: string
  /** Ready-to-show text: "incomplete, N files missing: <reason>". */
  note: string
}

function describeIncomplete(missingFiles: number | null, reason: string): WelcomeVaultIncomplete {
  const count = missingFiles === null ? 'files' : `${missingFiles} file${missingFiles === 1 ? '' : 's'}`
  return { missingFiles, reason, note: `incomplete, ${count} missing: ${reason}` }
}

/**
 * Service responsible for creating welcome vaults for new users.
 * All methods are designed to never throw — errors are logged internally.
 */
export interface IWelcomeVaultService {
  /**
   * Creates a welcome vault for the given user in the specified language.
   * - Creates vault via VaultService
   * - Copies template files from the language-specific template directory
   * - Logs errors but never throws
   * @param userId - The user to create the vault for
   * @param language - The language determining template content
   * @param overrideName - Optional vault name override (e.g. deduplicated). Uses config name if omitted.
   * @returns Vault info (id + path + name) on success, undefined on skip/failure
   */
  createWelcomeVault(userId: string, language: WelcomeVaultLanguage, overrideName?: string): Promise<WelcomeVaultResult | undefined>
}

// --- Implementation ---

/**
 * Creates welcome vaults with template content for new users.
 *
 * Never throws — all errors are caught, logged, and silently swallowed.
 * This ensures user account creation is never blocked by welcome vault issues.
 */
export class WelcomeVaultService implements IWelcomeVaultService {
  private readonly baseTemplateDir: string

  /** Maps language to template directory suffix */
  private static readonly TEMPLATE_DIRS: Record<WelcomeVaultLanguage, string> = {
    de: 'welcome-vault',
    en: 'welcome-vault-en',
  }

  constructor(
    private readonly vaultService: IVaultService,
    private readonly config: WelcomeVaultConfig,
    private readonly logger: ILogger,
    templatesDir: string,
  ) {
    this.baseTemplateDir = path.resolve(templatesDir)
  }

  /** @inheritdoc */
  async createWelcomeVault(userId: string, language: WelcomeVaultLanguage, overrideName?: string): Promise<WelcomeVaultResult | undefined> {
    try {
      // 1. Determine vault name and template directory based on language
      const vaultName = overrideName ?? this.config.name[language]
      const templateDir = this.getTemplateDir(language)

      // 2. Create vault
      const vault = await this.vaultService.createVault(vaultName, userId)

      // 3. Copy template files
      const incomplete = await this.copyTemplateFiles(vault.path, templateDir)

      return { vaultId: vault.id, storagePath: vault.path, vaultName, ...(incomplete !== undefined ? { incomplete } : {}) }
    } catch (error) {
      // Never throw — log and return
      this.logger.error('Failed to create welcome vault', {
        userId,
        language,
        error: error instanceof Error ? error.message : String(error),
      })
      return undefined
    }
  }

  /**
   * Returns the template directory path for the given language.
   * Falls back to German if the language-specific directory does not exist.
   */
  private getTemplateDir(language: WelcomeVaultLanguage): string {
    const dirName = WelcomeVaultService.TEMPLATE_DIRS[language]
    return path.join(this.baseTemplateDir, dirName)
  }

  /**
   * Copies all template files into the given vault path.
   * Missing or empty template directory is logged as a warning (not an error).
   * Each individual file copy is error-isolated.
   */
  private async copyTemplateFiles(vaultPath: string, templateDir: string): Promise<WelcomeVaultIncomplete | undefined> {
    // Full text for the log; the client only gets the error code (an fs message holds absolute server paths)
    const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
    const codeOf = (error: unknown): string => (error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown error')
    // Check if template directory exists
    try {
      await fs.access(templateDir)
    } catch (error) {
      this.logger.warn('Welcome vault template directory not found', {
        templateDir,
        error: reasonOf(error),
      })
      return describeIncomplete(null, `template folder not available (${codeOf(error)})`)
    }

    // Read all entries recursively
    let entries: string[]
    try {
      entries = await this.readDirRecursive(templateDir)
    } catch (error) {
      this.logger.error('Welcome vault template directory could not be read', { templateDir, error: reasonOf(error) })
      return describeIncomplete(null, `template folder not readable (${codeOf(error)})`)
    }

    if (entries.length === 0) {
      this.logger.warn('Welcome vault template directory is empty', {
        templateDir,
      })
      return describeIncomplete(null, 'template folder is empty')
    }

    let missing = 0
    let firstFailure = ''

    // Copy each file individually (error-isolated)
    for (const relativePath of entries) {
      try {
        const srcPath = path.join(templateDir, relativePath)
        const destPath = path.join(vaultPath, relativePath)

        // Ensure destination directory exists
        await fs.mkdir(path.dirname(destPath), { recursive: true })

        // Copy file
        await fs.copyFile(srcPath, destPath)
      } catch (error) {
        // Log but continue — partial copy is better than no copy
        missing++
        if (firstFailure === '') firstFailure = `${relativePath}: ${codeOf(error)}`
        this.logger.warn('Failed to copy template file', {
          relativePath,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    if (missing > 0) return describeIncomplete(missing, `first failure ${firstFailure}`)

    this.logger.info('Welcome vault template files copied', {
      fileCount: entries.length,
    })
    return undefined
  }

  /**
   * Recursively reads a directory and returns relative file paths.
   * Only regular files are included; directories are traversed but not listed.
   */
  private async readDirRecursive(dir: string, prefix = ''): Promise<string[]> {
    const results: string[] = []
    const entries = await fs.readdir(dir, { withFileTypes: true })

    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        const subEntries = await this.readDirRecursive(
          path.join(dir, entry.name),
          relativePath,
        )
        results.push(...subEntries)
      } else if (entry.isFile()) {
        results.push(relativePath)
      }
    }

    return results
  }
}

// --- Re-exports ---

export type { WelcomeVaultConfig, WelcomeVaultLanguage, OnUserCreatedFn } from './types.js'
