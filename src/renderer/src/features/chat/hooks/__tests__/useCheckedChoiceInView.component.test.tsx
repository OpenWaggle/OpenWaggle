import { fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { useCheckedChoiceInView } from '../useCheckedChoiceInView'
import { nextFrame } from '@/test-utils/next-frame'

/*
 * In a 420 x 400 pop-out at 125% a question's list of choices is 136px, and the checked choice was
 * below its fold; after a window narrowed with a choice picked, the list stayed at its top though
 * the checked choice had focus.
 */
function Choices() {
  const listRef = useRef<HTMLFieldSetElement>(null)
  useCheckedChoiceInView(listRef)
  return (
    <fieldset aria-label="Choices" ref={listRef}>
      <label>
        <input name="choice" type="radio" />
        First
      </label>
      <label>
        <input defaultChecked name="choice" type="radio" />
        Fourth
      </label>
    </fieldset>
  )
}

/**
 * The list, `height` px high, and its checked choice 150 to 190px down its content: jsdom lays
 * nothing out, so they get the boxes the app measured, and the choice moves as the list scrolls.
 */
function renderList(height: { current: number }) {
  let scrollTop = 0
  const list = HTMLFieldSetElement.prototype
  vi.spyOn(list, 'clientHeight', 'get').mockImplementation(() => height.current)
  // Defined once and deleted after each test. jsdom's `scrollTop` is `Element.prototype`'s: spied
  // on as a getter and a setter here, it left a spent spy on this prototype for the files a reused
  // worker runs next, where it hid their spy on `Element.prototype`.
  Object.defineProperty(list, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  vi.spyOn(list, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, 200, height.current),
  )
  vi.spyOn(HTMLLabelElement.prototype, 'getBoundingClientRect').mockImplementation(function box(
    this: HTMLLabelElement,
  ) {
    const top = this.textContent === 'Fourth' ? 150 : 0
    return new DOMRect(0, top - scrollTop, 200, 40)
  })
  render(<Choices />)
  return {
    list: screen.getByRole('group', { name: 'Choices' }),
    scrolled: () => scrollTop,
    scrollTo: (value: number) => {
      scrollTop = value
    },
  }
}

afterEach(() => {
  Reflect.deleteProperty(HTMLFieldSetElement.prototype, 'scrollTop')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

describe('a capped list of choices', () => {
  it('shows its checked choice when it appears', () => {
    const { scrolled } = renderList({ current: 100 })

    expect(scrolled()).toBe(90)
  })

  it('shows a checked choice taller than the list from its start', () => {
    // Five lines of a long choice in the 136px list at 125%: its radio is on its first line.
    const { scrolled } = renderList({ current: 30 })

    expect(scrolled()).toBe(150)
  })

  it('shows its checked choice again when its height changes', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(100))
    const height = { current: 100 }
    const { scrolled, scrollTo } = renderList(height)
    await nextFrame()
    // Moved back to its top, as when the select it replaced was swapped for it.
    scrollTo(0)

    height.current = 136
    resizeObservedTo(136)

    expect(scrolled()).toBe(54)
  })

  it('stays where the user scrolled it when its height changes', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(100))
    const height = { current: 100 }
    const { list, scrolled, scrollTo } = renderList(height)
    await nextFrame()

    fireEvent.wheel(list)
    scrollTo(20)
    height.current = 136
    resizeObservedTo(136)

    expect(scrolled()).toBe(20)
  })

  // The list never has focus itself, so the key comes from a choice in it.
  it('stays where a scroll key from a choice put it when its height changes', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(100))
    const height = { current: 100 }
    const { scrolled, scrollTo } = renderList(height)
    await nextFrame()

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Fourth' }), { key: 'PageUp' })
    scrollTo(20)
    height.current = 136
    resizeObservedTo(136)

    expect(scrolled()).toBe(20)
  })

  it('shows its checked choice again after an arrow key, which moves the choice', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(100))
    const height = { current: 100 }
    const { scrolled, scrollTo } = renderList(height)
    await nextFrame()

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Fourth' }), { key: 'ArrowDown' })
    scrollTo(0)
    height.current = 136
    resizeObservedTo(136)

    expect(scrolled()).toBe(54)
  })
})
