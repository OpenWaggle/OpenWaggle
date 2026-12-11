import type { GitBranchInfo } from '@shared/types/git'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionBranchRow } from '../SessionSummaryWorkspaceRows'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ copyToClipboard: vi.fn() }),
}))

/*
 * The Summary's branch picker is a dialog panel in the top layer. Like the other popover menus,
 * closing it by Escape or by a press outside gives focus back to its trigger, so a keyboard user
 * goes on from where they opened it instead of from the top of the page. It left focus on the
 * page's body: showing the dialog in the top layer had already focused its search field, so that
 * field was what it gave focus back to.
 */

/**
 * Chromium's top layer, which jsdom lacks: `showPopover` on a dialog focuses its first control
 * (the dialog focusing steps), and `:popover-open` matches while shown.
 */
beforeEach(() => {
  const shown = new WeakSet<Element>()
  const matches = Element.prototype.matches
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    return selector === ':popover-open' ? shown.has(this) : matches.call(this, selector)
  })
  Object.assign(HTMLElement.prototype, {
    showPopover(this: HTMLElement) {
      shown.add(this)
      if (this instanceof HTMLDialogElement) {
        this.querySelector<HTMLElement>('input, button')?.focus()
      }
    },
    hidePopover(this: HTMLElement) {
      shown.delete(this)
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
  Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
})

const main = {
  name: 'main',
  localName: 'main',
  fullName: 'refs/heads/main',
  isCurrent: true,
  isRemote: false,
  upstream: null,
  ahead: 0,
  behind: 0,
} satisfies GitBranchInfo

/** The picker as the Summary renders it: refreshing the branches while open, busy meanwhile. */
function Picker() {
  const [busy, setBusy] = useState(false)
  return (
    <>
      <SessionBranchRow
        branch="main"
        branches={[main]}
        busy={busy}
        error={null}
        onRefresh={() => setBusy(true)}
        onSelect={async () => true}
        onCreate={async () => true}
      />
      <p>Transcript</p>
      <input aria-label="Message input" />
    </>
  )
}

function openPicker() {
  const trigger = screen.getByRole('button', { name: 'Branch: main' })
  trigger.focus()
  fireEvent.click(trigger)
  expect(screen.getByRole('textbox', { name: 'Search branches' })).toHaveFocus()
  return trigger
}

describe('the Summary branch picker', () => {
  it('gives focus back to its trigger on Escape', async () => {
    render(<Picker />)
    const trigger = openPicker()

    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('gives focus back to its trigger after a press outside closes it', async () => {
    render(<Picker />)
    const trigger = openPicker()

    await act(async () => {
      const outside = screen.getByText('Transcript')
      fireEvent.pointerDown(outside)
      fireEvent.mouseDown(outside)
      fireEvent.mouseUp(outside)
      fireEvent.click(outside)
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('leaves focus where the user moved it before it closed', async () => {
    render(<Picker />)
    openPicker()
    const composer = screen.getByRole('textbox', { name: 'Message input' })
    composer.focus()

    await act(async () => {
      fireEvent.keyDown(composer, { key: 'Escape' })
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(composer).toHaveFocus()
  })
})
