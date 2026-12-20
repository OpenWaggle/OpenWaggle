import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { AppSettingsView } from '../AppSettingsView'
import { SettingsNav } from '../SettingsNav'
import { SettingsPage } from '../SettingsPage'

/*
 * Only the preload, the router and the tab that reads every provider's sign-in are replaced:
 * the nav, the back-to-app hook, the chat, preference and provider stores, and the Permissions
 * tab are the real ones.
 */
const mocks = vi.hoisted(() => ({ navigate: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getProviderModels: async () => [],
    getAuthAccountInfos: async () => ({}),
    listSessionProjectPage: async () => ({ paths: [], nextCursor: null }),
  }),
}))
// Settings navigation targets the app route tree, which a component test does not build.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
// The Connections tab reads every provider's sign-in; it has its own tests, and here it only
// shows which tab is mounted.
vi.mock('../sections/ConnectionsSection', () => ({
  ConnectionsSection: () => <div>Connections settings</div>,
}))

const initialChat = useChatStore.getInitialState()
const initialSessions = useSessionStore.getInitialState()
const initialPreferences = usePreferencesStore.getInitialState()
const initialProviders = useProviderStore.getInitialState()

beforeEach(() => {
  mocks.navigate.mockReset()
  // No project is open, so the resource tabs show their empty state without reading the Host.
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, projectPath: null, recentProjects: [] },
  })
})

afterEach(() => {
  useChatStore.setState(initialChat, true)
  useSessionStore.setState(initialSessions, true)
  usePreferencesStore.setState(initialPreferences, true)
  useProviderStore.setState(initialProviders, true)
})

function navButton(name: RegExp) {
  return within(screen.getByRole('navigation')).getByRole('button', { name })
}

describe('settings shell components', () => {
  it.each([
    { label: /Worktrees/, to: { to: '/settings/$tab', params: { tab: 'worktrees' } } },
    { label: /Permissions/, to: { to: '/settings/$tab', params: { tab: 'permissions' } } },
    { label: /General/, to: { to: '/settings' } },
  ])('navigates to the $label tab from the nav', ({ label, to }) => {
    renderWithQueryClient(<SettingsNav activeTab="general" />)

    fireEvent.click(navButton(label))

    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(to)
  })

  it('navigates from the narrow-window section picker', () => {
    renderWithQueryClient(<SettingsNav activeTab="general" />)

    fireEvent.change(screen.getByRole('combobox', { name: 'Settings section' }), {
      target: { value: 'connections' },
    })

    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/settings/$tab',
      params: { tab: 'connections' },
    })
  })

  it('lists active tabs only, active and inactive items in the same layout position', () => {
    renderWithQueryClient(<SettingsNav activeTab="appearance" />)

    expect(screen.queryByRole('button', { name: /Git/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Personalization/ })).not.toBeInTheDocument()
    expect(navButton(/Worktrees/)).toBeInTheDocument()
    expect(navButton(/Appearance/)).toHaveClass('w-full', 'justify-start')
    expect(navButton(/Shortcuts/)).toHaveClass('w-full', 'justify-start')
  })

  it('lists none of the tabs that became Sidebar pages (ADR 0093)', () => {
    renderWithQueryClient(<SettingsNav activeTab="general" />)

    const nav = within(screen.getByRole('navigation'))
    expect(nav.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'General',
      'Notifications',
      'Browser',
      'Web search',
      'Project actions',
      'Shortcuts',
      'Appearance',
      'Permissions',
      'Worktrees',
      'Connections',
    ])
    const picker = screen.getByRole('combobox', { name: 'Settings section' })
    expect(within(picker).queryByRole('option', { name: 'Memory' })).not.toBeInTheDocument()
    expect(within(picker).getAllByRole('option')).toHaveLength(10)
  })

  it('routes back to the active session from the settings page header', () => {
    useChatStore.setState({ activeSessionId: SessionId('session-1') })

    renderWithQueryClient(<SettingsPage activeTab="connections" />)
    fireEvent.click(screen.getByRole('button', { name: /Back to app/ }))

    expect(screen.getByText('Connections settings')).toBeInTheDocument()
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: 'session-1' },
    })
  })

  it.each([
    ['macOS, whose window buttons are drawn over it', 'Macintosh; Intel Mac OS X', true],
    ['Windows, which draws its own title bar', 'Windows NT 10.0; Win64; x64', false],
  ])('insets its header for the window buttons on %s', (_platform, userAgent, inset) => {
    const agent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    renderWithQueryClient(<SettingsPage activeTab="permissions" />)

    const header = screen.getByRole('button', { name: /Back to app/ }).parentElement
    expect(header?.classList.contains('pl-20')).toBe(inset)
    agent.mockRestore()
  })

  it('renders the tab the route names', () => {
    renderWithQueryClient(<SettingsPage activeTab="permissions" />)

    expect(screen.getByText('Access modes and saved approvals.')).toBeInTheDocument()
    expect(navButton(/^permissions$/i)).toBeInTheDocument()
  })

  it('renders AppSettingsView through the panel boundary', () => {
    renderWithQueryClient(<AppSettingsView activeTab="connections" />)

    expect(screen.getByText('Connections settings')).toBeInTheDocument()
    expect(screen.getByText('Settings')).toBeInTheDocument()
  })
})
