import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealInDock } from '../docked-card-reveal'

interface Box {
  readonly top: number
  readonly height: number
}

/** Gives an element the box the app measured, in the dock's coordinates: jsdom lays nothing out. */
function place(element: HTMLElement, { top, height }: Box) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

const START = 100

/**
 * A dock 110px high scrolled into its card, whose title is under an eyebrow line. The card's
 * decisions are pinned over the dock's lowest 80px, as in a 420x400 pop-out at 125%. `scrolled`
 * reads how far the dock was scrolled, as jsdom does not scroll.
 */
function dock({
  pinned = true,
  cardTop = -40,
  titleTop = 30,
}: {
  readonly pinned?: boolean
  readonly cardTop?: number
  readonly titleTop?: number
} = {}) {
  const scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  let scrollTop = START
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  const card = document.createElement('section')
  const title = document.createElement('p')
  const row = document.createElement('div')
  row.setAttribute('data-docked-actions', '')
  if (pinned) row.style.position = 'sticky'
  card.append(title, row)
  scroller.append(card)
  document.body.append(scroller)
  place(scroller, { top: 0, height: 110 })
  place(card, { top: cardTop, height: 200 })
  place(title, { top: titleTop, height: 16 })
  place(row, { top: 30, height: 80 })
  return { card, title, row, scrolled: () => scrollTop - START }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('revealInDock', () => {
  it('shows from the card top when the title then still clears the pinned decisions', () => {
    const { card, title, scrolled } = dock({ cardTop: -10, titleTop: 0 })

    revealInDock(card, title, card)

    // The card's top to the title's end is 26px, and 30px of the dock shows above the decisions.
    expect(scrolled()).toBe(-10)
  })

  it('brings a title under the pinned decisions above them', () => {
    const { card, title, scrolled } = dock({ titleTop: 30 })

    revealInDock(card, title, card)

    // From the card's top the title would end 86px down, under the decisions 30px down, so the
    // dock scrolls the title's end just above them.
    expect(scrolled()).toBe(16)
  })

  it('leaves the dock alone for a target that shows above the decisions', () => {
    const { card, title, scrolled } = dock({ titleTop: 4 })

    revealInDock(card, title)

    expect(scrolled()).toBe(0)
  })

  it('reveals nothing for the decisions themselves, which are always in view', () => {
    const { card, row, scrolled } = dock()
    const allow = document.createElement('button')
    row.append(allow)
    place(allow, { top: 60, height: 32 })

    revealInDock(card, allow)

    expect(scrolled()).toBe(0)
  })

  // Where the decisions take the whole dock, they stay in view.
  it('leaves the dock alone and says so where the decisions leave the target no room', () => {
    const { card, title, row, scrolled } = dock({ titleTop: 30 })
    place(row, { top: 10, height: 100 })

    expect(revealInDock(card, title, card)).toBe(false)
    expect(scrolled()).toBe(0)
  })

  // The layout check: at 125% the opened queue's first message was 84.99px in a room of 84.5px, and
  // stayed 10.5px down, its end under the queue's line.
  it('reveals a target less than a pixel taller than the room from its top, as layout at 125% is in fractions', () => {
    const { card, title, scrolled } = dock({ titleTop: 10 })
    place(title, { top: 10.5, height: 30.49 })

    expect(revealInDock(card, title)).toBe(true)
    expect(scrolled()).toBe(10.5)
  })

  it('scrolls only as far as the dock bottom when the decisions are not pinned', () => {
    const { card, title, scrolled } = dock({ pinned: false, titleTop: 100 })

    revealInDock(card, title)

    expect(scrolled()).toBe(6)
  })

  // A heading pinned at the dock's top covers what scrolls under it, as the decisions do at its
  // bottom.
  it('brings a target under the pinned heading below it', () => {
    const { card, title, row, scrolled } = dock({ titleTop: 10 })
    const heading = document.createElement('div')
    heading.setAttribute('data-docked-header', '')
    heading.style.position = 'sticky'
    Object.defineProperty(heading, 'offsetHeight', { value: 24 })
    card.prepend(heading)
    place(row, { top: 70, height: 40 })

    revealInDock(card, title)

    // The title starts 10px down, under the heading's 24px: the dock scrolls it 14px further.
    expect(scrolled()).toBe(-14)
  })

  // The queue folded above an opened card stays at the dock's top, and the card's heading is pinned
  // under it, at its offset.
  it('brings a target under a pinned heading that sits below a pinned line below them both', () => {
    const { card, title, row, scrolled } = dock({ titleTop: 40 })
    const heading = document.createElement('div')
    heading.setAttribute('data-docked-header', '')
    heading.style.position = 'sticky'
    heading.style.top = '20px'
    Object.defineProperty(heading, 'offsetHeight', { value: 24 })
    card.prepend(heading)
    place(row, { top: 100, height: 40 })

    revealInDock(card, title)

    // The title starts 40px down, under the 20px line and the 24px heading: 4px further.
    expect(scrolled()).toBe(-4)
  })

  // A request's question is in its pinned heading, and the card opened from its top under the
  // folded line pinned above it, which then covered the start of its body.
  // The title is measured by its heading's place in the card, not where it is stuck: a card whose
  // body is over twice its room opened at its end.
  it.each([
    [-40, -60],
    [-50, -70],
    [-120, -140],
  ])(
    'shows a card from its top under the line pinned above it, for a title in its pinned heading, the card top at %ipx',
    (cardTop, expected) => {
      const { card, title, row, scrolled } = dock({ cardTop, titleTop: 20 })
      const heading = document.createElement('div')
      heading.setAttribute('data-docked-header', '')
      heading.style.position = 'sticky'
      heading.style.top = '20px'
      Object.defineProperty(heading, 'offsetHeight', { value: 36 })
      heading.append(title)
      card.prepend(heading)
      place(row, { top: 100, height: 40 })

      revealInDock(card, title, card)

      // The card's top meets the dock 20px down, under the line.
      expect(scrolled()).toBe(expected)
    },
  )

  it('leaves the dock alone where the pinned heading and decisions leave the target no room', () => {
    const { card, title, row, scrolled } = dock({ titleTop: 10 })
    const heading = document.createElement('div')
    heading.setAttribute('data-docked-header', '')
    heading.style.position = 'sticky'
    Object.defineProperty(heading, 'offsetHeight', { value: 24 })
    card.prepend(heading)
    place(row, { top: 36, height: 74 })

    expect(revealInDock(card, title)).toBe(false)
    expect(scrolled()).toBe(0)
  })

  // An "Allow…" choice, drawn in the top layer above the dock, scrolled it.
  it('leaves the dock alone for a choice in a popover, which shows above the dock', () => {
    const { card, row, scrolled } = dock()
    const choices = document.createElement('fieldset')
    choices.setAttribute('popover', 'manual')
    const choice = document.createElement('button')
    choices.append(choice)
    row.append(choices)
    place(choice, { top: -60, height: 32 })

    revealInDock(card, choice)

    expect(scrolled()).toBe(0)
  })
})
