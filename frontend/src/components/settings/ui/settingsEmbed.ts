import { createContext, useContext } from 'react'

/**
 * True while a page is rendered inside the settings window. The window already shows the section name as the
 * first line, so a page must not repeat it as its own title; the same page opened as a standalone tab still does.
 */
export const SettingsEmbedContext = createContext(false)

/** Whether the calling page is shown inside the settings window. */
export function useInSettingsPanel(): boolean {
  return useContext(SettingsEmbedContext)
}
