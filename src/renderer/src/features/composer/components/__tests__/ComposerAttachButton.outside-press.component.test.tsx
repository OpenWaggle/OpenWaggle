import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ComposerAttachButton } from '../ComposerAttachButton'
import { Button } from '@/shared/ui/Button'

const continueReply = vi.fn()

/** The + menu next to a reply's action, as in a 420px pop-out where they sit 4px apart. */
function renderComposerMenu() {
  const fileInputRef: React.RefObject<HTMLInputElement | null> = { current: null }
  renderWithQueryClient(
    <>
      <Button variant="unstyled" onClick={continueReply}>
        Continue from here
      </Button>
      <ComposerAttachButton fileInputRef={fileInputRef} />
    </>,
  )
}

function addMenu() {
  return screen.queryByRole('menu')
}

describe('a press outside the composer’s + menu', () => {
  beforeEach(() => {
    continueReply.mockReset()
    useChatStore.setState({ activeSessionId: null, activeSession: null })
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/repo' } })
  })

  it.each([
    ['mouse', '[MouseLeft]'],
    ['touch', '[TouchA]'],
  ])('with a %s, closes the menu and does not continue the reply', async (_input, keys) => {
    const user = userEvent.setup()
    renderComposerMenu()
    await user.click(screen.getByRole('button', { name: 'Add to message' }))
    expect(screen.getByRole('menuitem', { name: /Use a skill/ })).toBeInTheDocument()

    await user.pointer({ keys, target: screen.getByRole('button', { name: 'Continue from here' }) })

    expect(addMenu()).toBeNull()
    expect(continueReply).not.toHaveBeenCalled()
  })

  it('returns focus to the + button, where Escape returns it', async () => {
    const user = userEvent.setup()
    renderComposerMenu()
    const trigger = screen.getByRole('button', { name: 'Add to message' })
    await user.click(trigger)
    expect(screen.getByRole('menuitem', { name: /Attach files/ })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    await act(() => user.click(screen.getByRole('button', { name: 'Continue from here' })))

    expect(addMenu()).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('leaves a press on a menu item to the item', async () => {
    const user = userEvent.setup()
    renderComposerMenu()
    await user.click(screen.getByRole('button', { name: 'Add to message' }))

    await user.click(screen.getByRole('menuitem', { name: /Use a skill/ }))

    expect(addMenu()).toBeNull()
    expect(continueReply).not.toHaveBeenCalled()
  })
})
