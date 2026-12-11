import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * In a 320 x 568 pop-out an opened question showed "Waiting for you" and then its last choices; its
 * title and first choices were above the fold, as the dock's scroll starts at its end. It now
 * starts at the card's top, the title first.
 */
const TITLE = 'Which way should the refactor of the session pop-out placement go?'

const QUESTION = {
  interactionId: 'select-1',
  sessionId: SessionId('session-1'),
  runId: 'run-1',
  kind: 'select',
  source: 'pi-ui',
  createdAt: 1,
  title: TITLE,
  choices: ['main', 'release'],
} satisfies AgentLoopInteraction

const SMALL = { narrow: true, short: false } as const

/** Gives an element the box the app measured, `top` less how far the dock scrolled. */
function place(element: Element, top: number, height: number, scrolled = () => 0) {
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, top - scrolled(), 300, height),
  )
}

/**
 * The dock, 120px high and scrolled to the card's end, as a reversed dock starts: the card's top
 * is 150px above it. jsdom lays nothing out, so the card, its title and its choices' field get the
 * boxes the app measured, and move as the dock scrolls.
 */
function renderInDock(size: { readonly narrow: boolean; readonly short: boolean } = SMALL) {
  let scrollTop = 0
  const scrolled = () => scrollTop
  const { container } = render(
    <ChatSurfaceSizeContext value={size}>
      <div style={{ overflowY: 'auto' }} data-testid="dock">
        <AgentInteractionComposerPrompt interactions={[QUESTION]} onRespond={vi.fn()} />
      </div>
    </ChatSurfaceSizeContext>,
  )
  const dock = screen.getByTestId('dock')
  Object.defineProperty(dock, 'scrollTop', {
    get: scrolled,
    set: (value: number) => {
      scrollTop = value
    },
  })
  place(dock, 0, 120)
  const card = container.querySelector('[data-question-ribbon]')
  if (card) place(card, -150, 270, scrolled)
  place(screen.getByText(TITLE), -120, 32, scrolled)
  // Inside the card, 190px below its top: it does not fit under the title in the 120px dock.
  const field = screen.getByRole('combobox', { name: TITLE })
  place(field, 40, 40, scrolled)
  return { dock, field, scrolled }
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** The dock resizes to `height`, and the frame after that passes. */
async function dockResizesTo(height: number) {
  resizeObservedTo(height)
  await nextFrame()
}

/** The user scrolls the dock with the wheel to `scrollTop`. */
function wheelTo(dock: HTMLElement, scrollTop: number) {
  fireEvent.wheel(dock)
  dock.scrollTop = scrollTop
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

describe('an opened question in a small chat', () => {
  it('starts at its top, its title first, rather than at its last choices', async () => {
    const { scrolled } = renderInDock()

    await nextFrame()

    expect(scrolled()).toBe(-150)
  })

  // The observer's first delivery, the frame after, was taken as a resize and showed the focused
  // field: the title showed for one frame.
  it('keeps its title first when its focused field does not fit under it', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { field, scrolled } = renderInDock()
    field.focus()

    await nextFrame()
    await nextFrame()

    expect(scrolled()).toBe(-150)
  })
})

// A roomy chat's dock scrolls once the transcript is down to its 4.5rem: at 560 x 700 and 110% a
// question over the queue showed its choices under a heading cut by the dock's top.
describe('an opened question in a roomy chat whose dock scrolls', () => {
  it('starts at its top too', async () => {
    const { scrolled } = renderInDock({ narrow: false, short: false })

    await nextFrame()

    expect(scrolled()).toBe(-150)
  })
})

// Every resize of the dock, such as a second line typed in the composer, took the card back to its
// start, over where the user had scrolled it.
describe('a question the user scrolled in a small chat', () => {
  it('stays where the user scrolled it with the wheel when the dock resizes', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { dock, scrolled } = renderInDock()
    await nextFrame()

    wheelTo(dock, -40)
    await dockResizesTo(100)

    expect(scrolled()).toBe(-40)
  })

  // The dock never has focus itself, so the key comes from a control in it.
  it('stays where a scroll key from a control in the dock put it when the dock resizes', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { dock, scrolled } = renderInDock()
    await nextFrame()

    fireEvent.keyDown(screen.getByRole('button', { name: `Cancel ${TITLE}` }), { key: 'PageUp' })
    dock.scrollTop = -40
    await dockResizesTo(100)

    expect(scrolled()).toBe(-40)
  })

  // On macOS, Command with an arrow scrolls to an end and Option a page.
  it.each([
    ['Command and the up arrow', { key: 'ArrowUp', metaKey: true }],
    ['Option and the down arrow', { key: 'ArrowDown', altKey: true }],
  ])('stays where %s from a control in the dock put it when the dock resizes', async (_, key) => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { dock, scrolled } = renderInDock()
    await nextFrame()

    fireEvent.keyDown(screen.getByRole('button', { name: `Cancel ${TITLE}` }), key)
    dock.scrollTop = -40
    await dockResizesTo(100)

    expect(scrolled()).toBe(-40)
  })

  it('shows its field again on a resize after a key that the field took itself', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { dock, field, scrolled } = renderInDock()
    await nextFrame()

    field.focus()
    fireEvent.keyDown(field, { key: 'PageDown' })
    dock.scrollTop = -100
    await dockResizesTo(100)

    expect(scrolled()).toBe(-40)
  })

  it('shows the field that took focus since, on the next resize', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { dock, field, scrolled } = renderInDock()
    await nextFrame()
    wheelTo(dock, -100)

    field.focus()
    // Where the field is out of view below the dock again, as when the card above it grew.
    dock.scrollTop = -100
    await dockResizesTo(100)

    // Down until its end, 180px from the dock's top, clears the dock's 120px.
    expect(scrolled()).toBe(-40)
  })
})
