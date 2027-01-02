/**
 * The hook's ref goes on an element, so this suite needs a DOM. The unit tier runs without the
 * React Compiler, as an uncompiled consumer would call the hook.
 *
 * @vitest-environment jsdom
 */
import { render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePageLayout } from '../usePageLayout'

const observers = { made: 0, disconnected: 0 }

class CountingResizeObserver {
  constructor() {
    observers.made += 1
  }

  observe() {}

  unobserve() {}

  disconnect() {
    observers.disconnected += 1
  }
}

function Page({ label }: { readonly label: string }) {
  const { ref, layout } = usePageLayout()
  return createElement('div', { ref, 'data-layout': layout }, label)
}

afterEach(() => {
  observers.made = 0
  observers.disconnected = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('usePageLayout widths', () => {
  it.each([
    [479, 'narrow'],
    [480, 'tight'],
    [484, 'tight'],
    [599, 'tight'],
    [600, 'compact'],
    [699, 'compact'],
    [700, 'beside'],
    [875, 'beside'],
    [876, 'wide'],
    [1400, 'wide'],
  ])('is %i px wide: %s', (width, expected) => {
    vi.stubGlobal('ResizeObserver', CountingResizeObserver)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, width, 800),
    )

    const view = render(createElement(Page, { label: 'a' }))

    expect(view.container.firstElementChild?.getAttribute('data-layout')).toBe(expected)
  })
})

describe('usePageLayout and the window', () => {
  it.each([
    [484, 800, 'tight'],
    [484, 699, 'narrow'],
    [560, 560, 'narrow'],
    [599, 700, 'tight'],
    [600, 600, 'compact'],
  ])('is a %i px page in a %i px window: %s', (page, windowWidth, expected) => {
    vi.stubGlobal('ResizeObserver', CountingResizeObserver)
    vi.stubGlobal('innerWidth', windowWidth)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, page, 800),
    )

    const view = render(createElement(Page, { label: 'a' }))

    expect(view.container.firstElementChild?.getAttribute('data-layout')).toBe(expected)
  })
})

describe('usePageLayout', () => {
  it('observes the page once however often it renders, and stops when it unmounts', () => {
    vi.stubGlobal('ResizeObserver', CountingResizeObserver)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 800),
    )
    const view = render(createElement(Page, { label: 'a' }))

    view.rerender(createElement(Page, { label: 'b' }))
    view.rerender(createElement(Page, { label: 'c' }))

    expect(view.container.firstElementChild?.getAttribute('data-layout')).toBe('narrow')
    expect(observers).toEqual({ made: 1, disconnected: 0 })
    view.unmount()
    expect(observers).toEqual({ made: 1, disconnected: 1 })
  })
})
