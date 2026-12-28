import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSidebarViewStore } from '@/features/sidebar/state'
import { SidebarRowsAppearanceSettings } from '../SidebarRowsAppearanceSettings'

describe('SidebarRowsAppearanceSettings', () => {
  beforeEach(() => {
    useSidebarViewStore.setState(useSidebarViewStore.getInitialState())
  })

  it('does not falsely mark a preset pressed when sections have mixed densities, and applies a clicked preset to all three', () => {
    render(<SidebarRowsAppearanceSettings />)

    expect(screen.getByRole('button', { name: /3-Zone Card/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByText(/Sections currently use per-section densities/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Compact Card/ }))

    expect(useSidebarViewStore.getState().rowDensity).toEqual({
      pinned: 'compact',
      projects: 'compact',
      chats: 'compact',
    })
    expect(screen.getByRole('button', { name: /Compact Card/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByText(/Sections currently use per-section densities/)).toBeNull()
  })

  it('toggles telemetry and auto-cleanup switches in the sidebar view store', () => {
    render(<SidebarRowsAppearanceSettings />)

    const autoArchive = screen.getByRole('switch', { name: 'Auto-archive merged idle sessions' })
    expect(autoArchive).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(autoArchive)
    expect(useSidebarViewStore.getState().rowDisplayPrefs.autoArchiveMerged).toBe(true)
  })
})
