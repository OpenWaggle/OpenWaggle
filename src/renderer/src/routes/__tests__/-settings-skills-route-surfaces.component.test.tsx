import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsRouteSurface } from '../-settings-route-surface'

const routeMocks = vi.hoisted(() => ({ pathname: '/settings/general' }))

vi.mock('@tanstack/react-router', () => ({
  useRouterState: <T,>(input: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => T
  }) => input.select({ location: { pathname: routeMocks.pathname } }),
}))

vi.mock('@/features/settings/components', () => ({
  AppSettingsView: ({ activeTab }: { readonly activeTab: string }) => (
    <section>Settings tab: {activeTab}</section>
  ),
}))

/** ADR 0093: eight tabs left Settings to become Sidebar pages. */
const MOVED_TABS = [
  'waggle',
  'extensions',
  'skills',
  'agents',
  'memory',
  'scheduled',
  'mcp',
  'archived',
] as const

describe('Settings without the tabs that became Sidebar pages', () => {
  beforeEach(() => {
    routeMocks.pathname = '/settings/general'
  })

  it.each(MOVED_TABS)('falls back to the route tab when the path names %s', async (tab) => {
    routeMocks.pathname = `/settings/${tab}`

    render(<SettingsRouteSurface tab="general" />)

    expect(await screen.findByText('Settings tab: general')).toBeInTheDocument()
  })
})
