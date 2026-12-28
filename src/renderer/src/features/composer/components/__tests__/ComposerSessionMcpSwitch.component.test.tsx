import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ComposerAttachButton } from '../ComposerAttachButton'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionMcpEnabled: vi.fn(),
    setSessionMcpEnabled: vi.fn(),
  },
}))
// The saved open project: a Chat must not read it as its own.
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => ({ projectPath: '/repo' }) }))

const projectSession = fromPartial<SessionDetail>({
  id: SessionId('session-1'),
  projectPath: '/repo',
})

const getSessionMcpEnabled = vi.mocked(api.getSessionMcpEnabled)
const setSessionMcpEnabled = vi.mocked(api.setSessionMcpEnabled)

function openMenu() {
  const fileInputRef: React.RefObject<HTMLInputElement | null> = { current: null }
  renderWithQueryClient(<ComposerAttachButton fileInputRef={fileInputRef} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add to message' }))
}

describe("the composer's per-Session MCP switch", () => {
  beforeEach(() => {
    getSessionMcpEnabled.mockReset()
    setSessionMcpEnabled.mockReset()
    useChatStore.setState({ activeSessionId: projectSession.id, activeSession: projectSession })
  })

  it('turns a migrated MCP-off Session back on', async () => {
    getSessionMcpEnabled.mockResolvedValue(false)
    // The Host keeps the switch: the read after the change answers what was set.
    setSessionMcpEnabled.mockImplementation(async ({ enabled }) => {
      getSessionMcpEnabled.mockResolvedValue(enabled)
      return enabled
    })
    openMenu()

    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
    // Turning MCP on applies from the next message, which starts the Session's servers.
    expect(toggle).toHaveTextContent('Turning it on applies from your next message.')
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(setSessionMcpEnabled).toHaveBeenCalledWith({ sessionId: 'session-1', enabled: true }),
    )
    await waitFor(() =>
      expect(screen.getByRole('menuitemcheckbox', { name: /Use MCP servers/ })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    )
  })

  // The + menu opened on this switch, its last item, and in a short window the menu scrolled to its
  // end, past Attach files.
  it('leaves focus on the first entry of the menu while the switch is on', async () => {
    getSessionMcpEnabled.mockResolvedValue(true)
    openMenu()

    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    // Opened again, with the switch known on from the start, as the app has it after a first look.
    const trigger = screen.getByRole('button', { name: 'Add to message' })
    fireEvent.click(trigger)
    fireEvent.click(trigger)

    expect(screen.getByRole('menuitem', { name: /Attach files/ })).toHaveFocus()
  })

  it('is on by default and switches a Session off', async () => {
    getSessionMcpEnabled.mockResolvedValue(true)
    setSessionMcpEnabled.mockResolvedValue(false)
    openMenu()

    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    // Turning it off stops the servers at once, a running reply's included.
    await waitFor(() => expect(toggle).toHaveTextContent('Turning it off stops them at once.'))
    await waitFor(() => expect(toggle).toBeEnabled())
    fireEvent.click(toggle)
    // Off at the click, before the Host answers.
    expect(screen.getByRole('menuitemcheckbox', { name: /Use MCP servers/ })).toHaveAttribute(
      'aria-checked',
      'false',
    )

    await waitFor(() =>
      expect(setSessionMcpEnabled).toHaveBeenCalledWith({
        sessionId: 'session-1',
        enabled: false,
      }),
    )
  })

  it('puts a refused switch back with a toast', async () => {
    getSessionMcpEnabled.mockResolvedValue(true)
    let refuse: () => void = () => undefined
    setSessionMcpEnabled.mockImplementation(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          refuse = () => reject(new Error('The Session was archived.'))
        }),
    )
    openMenu()
    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    await waitFor(() => expect(toggle).toBeEnabled())

    fireEvent.click(toggle)
    const moved = screen.getByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    expect(moved).toHaveAttribute('aria-checked', 'false')

    act(() => refuse())
    await waitFor(() =>
      expect(screen.getByRole('menuitemcheckbox', { name: /Use MCP servers/ })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    )
    expect(useUIStore.getState().toastData).toEqual({
      message: 'Could not change MCP for this Session: The Session was archived.',
      variant: 'error',
    })
  })

  it("names the project's servers in a project Session, and the user's own in a Chat", async () => {
    getSessionMcpEnabled.mockResolvedValue(true)
    openMenu()
    expect(
      await screen.findByText("This Session uses the project's MCP servers.", { exact: false }),
    ).toBeInTheDocument()
    cleanup()

    // A Chat has no project (ADR 0076), whatever the saved project still names.
    useChatStore.setState({
      activeSession: { ...projectSession, projectPath: null, chatFolderPath: '/chats/rent' },
    })
    openMenu()
    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Use MCP servers/ })
    await waitFor(() =>
      expect(toggle).toHaveTextContent(
        'This Session uses your MCP servers. Turning it off stops them at once.',
      ),
    )
  })

  it('is not offered before there is a Session', () => {
    useChatStore.setState({ activeSessionId: null, activeSession: null })
    openMenu()

    expect(screen.queryByRole('menuitemcheckbox', { name: /Use MCP servers/ })).toBeNull()
    expect(getSessionMcpEnabled).not.toHaveBeenCalled()
  })
})
