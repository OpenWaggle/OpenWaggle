import { render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { focusVisibleOnlyFromTheKeyboard } from '@/test-utils/mouse-focus'
import { Button } from '../Button'
import { useDockedCardLayout } from '../DockedCardActions'

/*
 * An opened card in a small chat scrolls what takes focus clear of its pinned decisions. A mouse
 * press focuses the control under it too, and the scroll moved that control from under the press
 * before its release: the click was lost.
 */
function Card() {
  const cardRef = useRef<HTMLElement>(null)
  const fold = useDockedCardFold(cardRef)
  const layout = useDockedCardLayout(fold, { showLabel: 'Review', hideLabel: 'Hide' })
  return (
    <section onFocus={layout.onFocus} ref={cardRef}>
      <Button>Details</Button>
      <div data-docked-actions="" style={{ position: 'sticky' }}>
        <Button>Allow once</Button>
      </div>
    </section>
  )
}

/** Gives an element the box the app measured: jsdom lays nothing out. */
function place(element: Element, top: number, height: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

/** The dock, 120px high: Details ends 114px down, under the decisions pinned from 80px. */
function renderInDock() {
  let scrollTop = 0
  render(
    <ChatSurfaceSizeContext value={{ narrow: true, short: false }}>
      <div data-testid="dock" style={{ overflowY: 'auto' }}>
        <Card />
      </div>
    </ChatSurfaceSizeContext>,
  )
  const dock = screen.getByTestId('dock')
  Object.defineProperty(dock, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  place(dock, 0, 120)
  const allow = screen.getByRole('button', { name: 'Allow once' })
  if (allow.parentElement) place(allow.parentElement, 80, 40)
  const details = screen.getByRole('button', { name: 'Details' })
  place(details, 90, 24)
  return { details, scrolled: () => scrollTop }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('an opened docked card in a small chat', () => {
  it('scrolls a control that takes focus from the keyboard clear of its decisions', () => {
    const { details, scrolled } = renderInDock()

    details.focus()

    expect(scrolled()).toBe(34)
  })

  it('leaves the dock still for the focus a mouse press gives', () => {
    const { details, scrolled } = renderInDock()
    focusVisibleOnlyFromTheKeyboard()

    details.focus()

    expect(scrolled()).toBe(0)
  })
})
