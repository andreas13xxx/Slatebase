import type { ReactNode } from 'react'
import { useInSettingsPanel } from './settingsEmbed'
import './SettingUI.css'

export interface SettingsPageHeadingProps {
  /** The section name. */
  children: ReactNode
}

/**
 * First line of a settings page, left-aligned. Renders nothing inside the settings window (which shows the section
 * name itself) and an `h1` when the page is opened as a standalone tab, so every page starts the same way.
 */
export function SettingsPageHeading({ children }: SettingsPageHeadingProps) {
  if (useInSettingsPanel()) return null
  return <h1 className="settings-page-heading">{children}</h1>
}
