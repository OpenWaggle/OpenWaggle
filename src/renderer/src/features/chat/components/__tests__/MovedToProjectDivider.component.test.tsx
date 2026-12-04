import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { MovedToProjectDivider } from '../MovedToProjectDivider'

/** The transcript marks where a Chat moved to a project (ADR 0076). */
describe('MovedToProjectDivider', () => {
  beforeEach(() => {
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: { ...DEFAULT_SETTINGS, projectDisplayNames: { '/repo/derkit': 'Derkit app' } },
    })
  })

  it('names the project the Chat moved to', () => {
    render(<MovedToProjectDivider projectPath="/repo/gosafe" />)
    expect(screen.getByRole('separator', { name: 'Moved to gosafe' })).toBeInTheDocument()
    expect(screen.getByText('Moved to gosafe')).toBeInTheDocument()
  })

  it('uses the name the person gave the project', () => {
    render(<MovedToProjectDivider projectPath="/repo/derkit" />)
    expect(screen.getByText('Moved to Derkit app')).toBeInTheDocument()
  })
})
