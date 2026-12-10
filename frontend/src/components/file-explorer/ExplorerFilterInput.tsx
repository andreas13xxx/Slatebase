import type { Ref } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from '../../i18n'

/** Props of the file explorer's name filter input. */
export interface ExplorerFilterInputProps {
  /** Current filter text. */
  value: string
  /** Called with the new text on every change (and with '' when the filter is cleared). */
  onChange: (value: string) => void
  /** Ref to the text input, so the explorer can focus it when the filter is switched on. */
  inputRef?: Ref<HTMLInputElement>
}

/**
 * Filter field above the file list (Obsidian 1.16 "Show search filter"). Escape clears the text; a
 * clear button appears while there is text.
 */
export function ExplorerFilterInput({ value, onChange, inputRef }: ExplorerFilterInputProps) {
  const { t } = useTranslation()
  return (
    <div className="file-explorer-filter" role="search">
      <input
        ref={inputRef}
        type="text"
        className="file-explorer-filter__input"
        value={value}
        placeholder={t('commonUi.c_es_filterPlaceholder')}
        aria-label={t('commonUi.c_es_filterLabel')}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value !== '') {
            e.preventDefault()
            e.stopPropagation()
            onChange('')
          }
        }}
      />
      {value !== '' && (
        <button
          type="button"
          className="file-explorer-filter__clear"
          aria-label={t('commonUi.c_es_filterClear')}
          title={t('commonUi.c_es_filterClear')}
          onClick={() => onChange('')}
        >
          <X size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
