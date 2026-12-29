/**
 * Settings registry providing static section definitions and query methods.
 * Manages the mapping of categories to sections with role-based filtering.
 */

import type { SettingsCategory, SettingsSection } from './settingsState'

/** Static definition of a settings section for navigation and search. */
export interface ISettingsSectionDef {
  /** Unique section identifier. */
  id: SettingsSection
  /** i18n key for the section label. */
  labelKey: string
  /** Category this section belongs to. */
  category: SettingsCategory
  /** Whether this section requires admin role to be visible. */
  requiresAdmin: boolean
  /** Whether this section is only interactive when a vault is selected. */
  requiresVault: boolean
  /** Backend feature-toggle name gating this section, if any (e.g. 'git-sync'). Disabled/hidden when the feature is off. */
  feature?: string
}

/** Registry of all available settings sections. */
export interface ISettingsRegistry {
  /** Returns visible categories based on admin role. */
  getCategories(isAdmin: boolean): SettingsCategory[]
  /** Returns sections for a given category, filtered by admin role. */
  getSections(category: SettingsCategory, isAdmin: boolean): ISettingsSectionDef[]
  /** Returns all sections across all visible categories for the given admin level. */
  getAllSections(isAdmin: boolean): ISettingsSectionDef[]
  /** Finds a section by ID across all sections (ignores admin filter). */
  findSection(id: SettingsSection): ISettingsSectionDef | undefined
}

/** All settings section definitions in display order. */
export const SETTINGS_SECTIONS: ISettingsSectionDef[] = [
  // Konto
  { id: 'profile', labelKey: 'settings.sections.profile', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'password', labelKey: 'settings.sections.password', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'security', labelKey: 'settings.sections.security', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'sessions', labelKey: 'settings.sections.sessions', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'mcp-tokens', labelKey: 'settings.sections.mcpTokens', category: 'account', requiresAdmin: false, requiresVault: false, feature: 'mcp' },
  { id: 'public-shares', labelKey: 'settings.sections.publicShares', category: 'account', requiresAdmin: false, requiresVault: false, feature: 'public-shares' },
  { id: 'appearance', labelKey: 'settings.sections.appearance', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'my-vaults', labelKey: 'settings.sections.myVaults', category: 'account', requiresAdmin: false, requiresVault: false },
  { id: 'delete-account', labelKey: 'settings.sections.deleteAccount', category: 'account', requiresAdmin: false, requiresVault: false },
  // Vault
  { id: 'vault-config', labelKey: 'settings.sections.vaultConfig', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'plugins', labelKey: 'settings.sections.plugins', category: 'vault', requiresAdmin: false, requiresVault: true, feature: 'obsidian-plugin-compat' },
  { id: 'editor-files', labelKey: 'settings.sections.editorFiles', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'keybindings', labelKey: 'settings.sections.keybindings', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'page-preview', labelKey: 'settings.sections.pagePreview', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'keychain', labelKey: 'settings.sections.keychain', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'vault-appearance', labelKey: 'settings.sections.vaultAppearance', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'themes', labelKey: 'settings.sections.themes', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'css-snippets', labelKey: 'settings.sections.cssSnippets', category: 'vault', requiresAdmin: false, requiresVault: true },
  { id: 'git-sync', labelKey: 'settings.sections.gitSync', category: 'vault', requiresAdmin: false, requiresVault: true, feature: 'git-sync' },
  // Integrations
  { id: 'companion', labelKey: 'settings.sections.companion', category: 'integrations', requiresAdmin: false, requiresVault: true, feature: 'companion' },
  { id: 'mail-import', labelKey: 'settings.sections.mailImport', category: 'integrations', requiresAdmin: false, requiresVault: false, feature: 'mail-import' },
  { id: 'calendar', labelKey: 'settings.sections.calendar', category: 'integrations', requiresAdmin: false, requiresVault: false, feature: 'calendar' },
  { id: 'timeline', labelKey: 'settings.sections.timeline', category: 'integrations', requiresAdmin: false, requiresVault: false, feature: 'timeline' },
  { id: 'owntracks', labelKey: 'settings.sections.owntracks', category: 'integrations', requiresAdmin: false, requiresVault: false, feature: 'owntracks' },
  { id: 'whatsapp', labelKey: 'settings.sections.whatsapp', category: 'integrations', requiresAdmin: false, requiresVault: false, feature: 'whatsapp' },
  // Administration
  { id: 'server-config', labelKey: 'settings.sections.serverConfig', category: 'administration', requiresAdmin: true, requiresVault: false },
  { id: 'user-management', labelKey: 'settings.sections.userManagement', category: 'administration', requiresAdmin: true, requiresVault: false },
  { id: 'vault-management', labelKey: 'settings.sections.vaultManagement', category: 'administration', requiresAdmin: true, requiresVault: false },
  { id: 'feature-toggles', labelKey: 'settings.sections.featureToggles', category: 'administration', requiresAdmin: true, requiresVault: false },
  { id: 'server-restart', labelKey: 'settings.sections.serverRestart', category: 'administration', requiresAdmin: true, requiresVault: false },
]

/**
 * Creates a settings registry instance that provides query methods
 * over the static section definitions.
 *
 * @returns An ISettingsRegistry implementation.
 */
export function createSettingsRegistry(): ISettingsRegistry {
  return {
    getCategories(isAdmin: boolean): SettingsCategory[] {
      const categories: SettingsCategory[] = ['account', 'vault', 'integrations']
      if (isAdmin) {
        categories.push('administration')
      }
      return categories
    },

    getSections(category: SettingsCategory, isAdmin: boolean): ISettingsSectionDef[] {
      return SETTINGS_SECTIONS.filter((section) => {
        if (section.category !== category) return false
        if (section.requiresAdmin && !isAdmin) return false
        return true
      })
    },

    getAllSections(isAdmin: boolean): ISettingsSectionDef[] {
      const categories = this.getCategories(isAdmin)
      return SETTINGS_SECTIONS.filter((section) => {
        if (!categories.includes(section.category)) return false
        if (section.requiresAdmin && !isAdmin) return false
        return true
      })
    },

    findSection(id: SettingsSection): ISettingsSectionDef | undefined {
      return SETTINGS_SECTIONS.find((section) => section.id === id)
    },
  }
}
