import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import type { SidebarSessionActions } from '../../model'
import { SessionItemContextMenu } from '../SessionItemContextMenu'
import { SessionListItem } from '../SessionListItem'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    copyToClipboard: vi.fn(),
    showConfirm: vi.fn(),
    getChatFolderContents: async () => null,
  }),
}))

const SESSION_ID = SessionId('session-1')
const SESSION = {
  id: SESSION_ID,
  title: 'Target session',
  projectPath: '/repo',
  messageCount: 4,
  createdAt: 1,
  updatedAt: 2,
}

function renderRow() {
  const actions: SidebarSessionActions = {
    select: vi.fn(),
    delete: vi.fn(),
    archive: vi.fn(),
    clone: vi.fn(),
    markUnread: vi.fn(),
    togglePin: vi.fn(),
    popOut: vi.fn(),
  }
  render(<SessionListItem session={SESSION} actions={actions} />)
  return actions
}

function popOut(sessionId: SessionId | null) {
  useSessionPopOutStore.setState({ poppedOutSessionId: sessionId, known: true })
}

describe('Pop out from a sidebar row (docs/specs/session-pop-out.md, decision 3)', () => {
  afterEach(() => popOut(null))

  it('pops the Session out from the row’s hover icon, without opening the row', () => {
    const actions = renderRow()
    fireEvent.click(screen.getByRole('button', { name: 'Pop out: Target session' }))
    expect(actions.popOut).toHaveBeenCalledExactlyOnceWith(SESSION_ID)
    expect(actions.select).not.toHaveBeenCalled()
  })

  it('makes the popped-out row’s icon Return to app, which opens the Session here', () => {
    popOut(SESSION_ID)
    const actions = renderRow()
    fireEvent.click(screen.getByRole('button', { name: 'Return to app: Target session' }))
    expect(actions.select).toHaveBeenCalledExactlyOnceWith(SESSION_ID)
    expect(actions.popOut).not.toHaveBeenCalled()
  })

  it('offers Pop out in the row menu, and Return to app once popped out', () => {
    const actions = renderRow()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Target session' }))
    fireEvent.click(screen.getByText('Pop out'))
    expect(actions.popOut).toHaveBeenCalledExactlyOnceWith(SESSION_ID)
    expect(screen.queryByText('Pop out')).not.toBeInTheDocument()

    popOut(SESSION_ID)
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Target session' }))
    fireEvent.click(screen.getByText('Return to app'))
    expect(actions.select).toHaveBeenCalledExactlyOnceWith(SESSION_ID)
  })

  it('offers no Pop out for an archived Session, as a Hive row shows one', () => {
    const actions = renderRow()
    render(
      <SessionItemContextMenu
        open
        position={{ x: 0, y: 0 }}
        sessionId={SessionId('archived-worker')}
        state={{ isPinned: false, archived: true }}
        actions={actions}
        commands={{ rename: vi.fn() }}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('Delete session')).toBeInTheDocument()
    expect(screen.queryByText('Pop out')).not.toBeInTheDocument()
  })
})
