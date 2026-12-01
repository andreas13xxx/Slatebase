/**
 * Input that keeps what is typed locally and commits on blur, Enter or unmount.
 * Native number and time inputs fire `change` per digit or segment; committing
 * each one would snap the field back to a half-typed, invalid value.
 *
 * @module components/settings/CompanionDraftInput
 */
import { useCallback, useRef, useState } from 'react'
import { useCommitOnUnmount } from '../context-panel/property-controls/useCommitOnUnmount'

interface DraftInputProps {
  id: string
  type: 'text' | 'number' | 'time'
  value: string
  disabled?: boolean
  min?: number
  max?: number
  maxLength?: number
  /** Called with the typed value on blur, Enter and unmount. */
  onCommit: (value: string) => void
}

/** A text, number or time input with a draft that commits when the user is done. */
export function DraftInput({ id, type, value, disabled, min, max, maxLength, onCommit }: DraftInputProps) {
  const [draft, setDraft] = useState(value)
  const [shownValue, setShownValue] = useState(value)
  const dirty = useRef(false)

  // A change from outside (reset, another tab) replaces the draft.
  if (value !== shownValue) {
    setShownValue(value)
    setDraft(value)
  }

  const flush = useCallback(() => {
    if (!dirty.current) return
    dirty.current = false
    onCommit(draft)
  }, [draft, onCommit])
  useCommitOnUnmount(flush)

  return (
    <input
      id={id}
      type={type}
      className="settings-field-input"
      value={draft}
      disabled={disabled}
      min={min}
      max={max}
      maxLength={maxLength}
      onChange={(e) => { dirty.current = true; setDraft(e.target.value) }}
      onBlur={flush}
      onKeyDown={(e) => { if (e.key === 'Enter') flush() }}
    />
  )
}
