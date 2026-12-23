import { describe, test, expect } from 'vitest'
import { render } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { ChoiceModal } from './ChoiceModal'

describe('ChoiceModal accessibility', () => {
  test('has no axe violations', async () => {
    const { container } = render(
      <ChoiceModal
        title="Datei existiert bereits"
        message="Was soll geschehen?"
        choices={[
          { value: 'skip', label: 'Überspringen' },
          { value: 'overwrite', label: 'Überschreiben', variant: 'danger' },
        ]}
        onChoose={() => {}}
        onCancel={() => {}}
      />,
    )
    expect(await axe(container)).toHaveNoViolations()
  })
})
