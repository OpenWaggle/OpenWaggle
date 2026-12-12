import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { events, Menu, menu, Target } from './click-outside-fixtures'

// A press outside open menus that are stacked: one opened from another, or under a modal dialog.

beforeEach(() => {
  events.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('stacked menus', () => {
  /** The inner menu opens from the outer one, as a submenu or a picker in a menu does. */
  async function openInner(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Inner trigger' }))
    expect(menu('Inner')).not.toBeNull()
    events.length = 0
  }

  it('a press inside a submenu shown elsewhere does not close the menu it opened from', async () => {
    const user = userEvent.setup()
    render(
      <Menu name="Outer">
        <Menu name="Inner" portal initiallyOpen={false} />
      </Menu>,
    )
    await openInner(user)

    await user.click(screen.getByRole('menuitem', { name: 'Inner item' }))

    expect(events).toEqual(['Inner item'])
    expect(menu('Outer')).not.toBeNull()
    expect(menu('Inner')).not.toBeNull()
  })

  it('a press in the outer menu closes the inner one and reaches the outer item', async () => {
    const user = userEvent.setup()
    render(
      <Menu name="Outer">
        <Menu name="Inner" portal initiallyOpen={false} />
      </Menu>,
    )
    await openInner(user)

    await user.click(screen.getByRole('menuitem', { name: 'Outer item' }))

    expect(events).toEqual(['Outer item'])
    expect(menu('Outer')).not.toBeNull()
    expect(menu('Inner')).toBeNull()
  })

  it('a press outside both closes both and reaches nothing', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Outer">
          <Menu name="Inner" portal initiallyOpen={false} />
        </Menu>
      </>,
    )
    await openInner(user)

    await user.click(screen.getByRole('button', { name: 'Continue from here' }))

    expect(menu('Outer')).toBeNull()
    expect(menu('Inner')).toBeNull()
    expect(events).toEqual([])
  })
})

describe('modal dialogs', () => {
  /** jsdom opens no dialog modally, so `:modal` answers for the dialogs a test marks as modal. */
  function treatMarkedDialogsAsModal() {
    const matches = Element.prototype.matches
    vi.spyOn(HTMLDialogElement.prototype, 'matches').mockImplementation(function modal(
      this: HTMLDialogElement,
      selector: string,
    ) {
      return selector === ':modal' ? this.hasAttribute('data-modal') : matches.call(this, selector)
    })
  }

  it('a press in a command palette over an open menu reaches the palette and leaves the menu', async () => {
    treatMarkedDialogsAsModal()
    const user = userEvent.setup()
    render(
      <>
        <Menu name="Add" />
        <dialog data-modal open>
          <Target label="Run command" />
        </dialog>
      </>,
    )

    await user.click(screen.getByRole('button', { name: 'Run command' }))

    expect(events).toContain('Run command click')
    expect(menu('Add')).not.toBeNull()
  })

  it('a press elsewhere in a dialog closes the menu inside it and reaches nothing', async () => {
    treatMarkedDialogsAsModal()
    const user = userEvent.setup()
    render(
      <dialog data-modal open>
        <Target label="Save" />
        <Menu name="Branch" />
      </dialog>,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(menu('Branch')).toBeNull()
    expect(events).toEqual([])
  })
})
