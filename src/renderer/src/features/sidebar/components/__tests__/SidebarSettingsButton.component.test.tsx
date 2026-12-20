import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SidebarSettingsButton } from '../SidebarNavigation'

describe('SidebarSettingsButton', () => {
  it('opens Settings from the full-width row', () => {
    const onOpenSettings = vi.fn()
    render(<SidebarSettingsButton onOpenSettings={onOpenSettings} />)

    const settings = screen.getByRole('button', { name: 'Settings' })
    expect(settings).toHaveTextContent('Settings')
    expect(settings).toHaveClass('flex-1')

    fireEvent.click(settings)
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  // Usage & Cost is a row in Pages now (ADR 0093).
  it('has no Usage & Cost button', () => {
    render(<SidebarSettingsButton onOpenSettings={vi.fn()} />)

    expect(screen.queryByRole('button', { name: 'Usage & Cost' })).toBeNull()
  })
})
