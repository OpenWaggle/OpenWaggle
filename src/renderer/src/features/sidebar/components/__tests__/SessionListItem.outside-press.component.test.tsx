import { SessionId } from '@shared/types/brand'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SidebarSessionActions } from '../../model'
import { SessionListItem } from '../SessionListItem'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    copyToClipboard: vi.fn(),
    showConfirm: vi.fn(),
    getChatFolderContents: async () => null,
  }),
}))

function session(id: string, title: string) {
  return {
    id: SessionId(id),
    title,
    projectPath: '/repo',
    messageCount: 4,
    createdAt: 1,
    updatedAt: 2,
  }
}

function renderRows() {
  const actions: SidebarSessionActions = {
    select: vi.fn(),
    delete: vi.fn(),
    archive: vi.fn(),
    clone: vi.fn(),
    markUnread: vi.fn(),
    togglePin: vi.fn(),
    popOut: vi.fn(),
  }
  render(
    <>
      <SessionListItem session={session('session-1', 'First session')} actions={actions} />
      <SessionListItem session={session('session-2', 'Second session')} actions={actions} />
    </>,
  )
  return actions
}

function row(title: string) {
  return screen.getByRole('button', { name: title })
}

describe('a press outside a Session row’s context menu', () => {
  it.each([
    ['mouse', '[MouseLeft]'],
    ['touch', '[TouchA]'],
  ])('with a %s, closes the menu and does not open the other row', async (_input, keys) => {
    const user = userEvent.setup()
    const actions = renderRows()
    await user.pointer({ keys: '[MouseRight]', target: row('First session') })
    expect(screen.getByText('Pop out')).toBeInTheDocument()

    await user.pointer({ keys, target: row('Second session') })

    expect(screen.queryByText('Pop out')).not.toBeInTheDocument()
    expect(actions.select).not.toHaveBeenCalled()
  })

  it('with a right click, closes the menu and opens none on the other row', async () => {
    const user = userEvent.setup()
    renderRows()
    await user.pointer({ keys: '[MouseRight]', target: row('First session') })

    await user.pointer({ keys: '[MouseRight]', target: row('Second session') })

    expect(screen.queryByText('Pop out')).not.toBeInTheDocument()
  })

  it('leaves the next press on the row to the row', async () => {
    const user = userEvent.setup()
    const actions = renderRows()
    await user.pointer({ keys: '[MouseRight]', target: row('First session') })
    await user.click(row('Second session'))

    await user.click(row('Second session'))

    expect(actions.select).toHaveBeenCalledExactlyOnceWith(SessionId('session-2'))
  })
})
