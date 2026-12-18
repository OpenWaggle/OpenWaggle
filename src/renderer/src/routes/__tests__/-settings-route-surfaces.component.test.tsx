import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsRouteSurface } from '../-settings-route-surface'

interface RouterState {
  readonly location: { readonly pathname: string }
}

const routeMocks = vi.hoisted(() => ({ pathname: '/settings/general' }))

vi.mock('@tanstack/react-router', () => ({
  useRouterState: <T,>(input: { readonly select: (state: RouterState) => T }) =>
    input.select({ location: { pathname: routeMocks.pathname } }),
}))

vi.mock('@/features/settings/components', () => ({
  AppSettingsView: ({ activeTab }: { readonly activeTab: string }) => (
    <section>Settings tab: {activeTab}</section>
  ),
}))

describe('settings route surface', () => {
  beforeEach(() => {
    routeMocks.pathname = '/settings/general'
  })

  it.each(['connections', 'worktrees', 'permissions', 'notifications'])(
    'derives the %s tab from the route tab segment',
    async (tab) => {
      routeMocks.pathname = `/settings/${tab}`

      render(<SettingsRouteSurface tab="general" />)

      expect(await screen.findByText(`Settings tab: ${tab}`)).toBeInTheDocument()
    },
  )

  it('falls back to the provided settings tab for non-tab paths', async () => {
    routeMocks.pathname = '/settings/unknown'

    render(<SettingsRouteSurface tab="appearance" />)

    expect(await screen.findByText('Settings tab: appearance')).toBeInTheDocument()
  })
})
