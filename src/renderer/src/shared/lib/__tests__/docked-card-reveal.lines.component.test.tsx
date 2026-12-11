import { afterEach, describe, expect, it, vi } from 'vitest'
import { openedAfter, revealInDock } from '../docked-card-reveal'

interface Box {
  readonly top: number
  readonly height: number
}

/** Gives an element the box the app measured, in the dock's coordinates: jsdom lays nothing out. */
function place(element: HTMLElement, { top, height }: Box) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

const START = 100
const LINE_HEIGHT = 40

/**
 * A dock 110px high holding an opened card, a title in its body and its decisions, 40px high.
 * `scrolled` reads how far the dock was scrolled, as jsdom does not scroll.
 */
function dock() {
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
  row.setAttribute('data-docked-actions', 'pinned')
  row.style.position = 'sticky'
  card.append(title, row)
  scroller.append(card)
  document.body.append(scroller)
  place(scroller, { top: 0, height: 110 })
  place(card, { top: -40, height: 200 })
  place(row, { top: 70, height: LINE_HEIGHT })
  return { scroller, card, title, row, scrolled: () => scrollTop - START }
}

/** A folded request's line in the dock, before or after the opened card, styled as `globals.css`. */
function foldedRequest(
  { scroller, card }: { readonly scroller: HTMLElement; readonly card: HTMLElement },
  {
    after,
    position,
    top,
  }: { readonly after: boolean; readonly position: string; readonly top: string },
) {
  const line = document.createElement('section')
  line.setAttribute('data-request-folded', '')
  line.style.position = position
  line.style.top = top
  Object.defineProperty(line, 'offsetHeight', { value: LINE_HEIGHT })
  if (after) scroller.append(line)
  else scroller.insertBefore(line, card)
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('revealInDock beside the folded lines', () => {
  // The folded request pins at the dock's top over the opened queue, which has no pinned heading,
  // and covered the start of its first message.
  it('brings a target under the folded request line pinned above the card below that line', () => {
    const view = dock()
    foldedRequest(view, { after: false, position: 'sticky', top: '0px' })
    place(view.title, { top: 10, height: 16 })

    revealInDock(view.card, view.title)

    expect(view.scrolled()).toBe(-30)
  })

  it.each([
    ['scrolls with the dock above the card', { after: false, position: 'static', top: 'auto' }],
    [
      'is stuck at the dock bottom below the card',
      { after: true, position: 'sticky', top: 'auto' },
    ],
  ])('leaves the dock top to the card where the folded request line %s', (_where, line) => {
    const view = dock()
    foldedRequest(view, line)
    place(view.title, { top: 10, height: 16 })

    revealInDock(view.card, view.title)

    expect(view.scrolled()).toBe(0)
  })

  // The decisions pin above the folded queue line where that pins too. Measured where they sat, at
  // the card end below the dock, the room left a title under them, over the decisions once stuck.
  it('ends the room where the decisions are once stuck above the folded queue line', () => {
    const view = dock()
    view.row.style.bottom = `${String(LINE_HEIGHT)}px`
    place(view.row, { top: 120, height: LINE_HEIGHT })
    place(view.title, { top: 50, height: 16 })

    revealInDock(view.card, view.title)

    // Stuck, the decisions start 30px down: 110px less the line and their own 40px.
    expect(view.scrolled()).toBe(36)
  })
})

describe('openedAfter', () => {
  it.each([
    ['folded, a line on the composer, is no opened card', true, false],
    ['opened is an opened card', false, true],
  ])('says the queue shell below the card %s', (_what, folded, opened) => {
    const { scroller, card } = dock()
    const shell = document.createElement('div')
    const line = document.createElement('div')
    line.setAttribute('data-docked-card', folded ? 'collapsed' : 'line')
    shell.append(line)
    if (folded) shell.setAttribute('data-docked-folded', '')
    scroller.append(shell)
    place(shell, { top: 70, height: LINE_HEIGHT })

    expect(openedAfter(card, scroller)).toBe(opened)
  })

  // A status widget below a request counted as a card opened below it, so the request started at
  // its top as it does once the queue below it opens. An extension's interaction card, which has no
  // heading or decisions of the dock's own, is one.
  it.each([
    ["an extension's status widget", 'Extension status', false, false],
    ["the queue's unavailable notice", 'The queue is unavailable. Retry', false, false],
    ["an extension's interaction card", 'Choose where to deploy', true, true],
  ])('says whether %s below the card is an opened card', (_what, text, cardPart, opened) => {
    const { scroller, card } = dock()
    const box = document.createElement('section')
    box.textContent = text
    if (cardPart) box.setAttribute('data-docked-card-part', '')
    scroller.append(box)
    place(box, { top: 70, height: LINE_HEIGHT })

    expect(openedAfter(card, scroller)).toBe(opened)
  })
})
