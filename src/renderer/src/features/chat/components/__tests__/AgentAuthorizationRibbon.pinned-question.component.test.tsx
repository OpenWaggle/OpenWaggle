import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * An opened request pins its question with its heading only where its body then keeps Details whole
 * between its pinned rows. The heights are the smallest pop-out's at 125% with touch: the kind's
 * row 35px, the question 20px, the decisions on two rows 109px, Details 30px.
 */
const HEADLINE = 'Allow action start?'
const KIND = 35
const QUESTION = 20
const DECISIONS = 109
const DETAILS = 30
/** The room the transcript and the dock share at 420 × 400: Details then has 14px, or 40px. */
const TIGHT = 178
const ROOMY = 204

/**
 * The heights the test lays out: the transcript's and the dock's, and a question's. With `above`,
 * a question in the body is 23px above the dock's top, its card 58px, as the dock showed them at
 * the end of its scroll once the question moved; they move down as the dock scrolls up
 * (`scrollTop`, as jsdom does not scroll).
 */
const layout = { transcript: 0, dock: TIGHT, question: QUESTION, above: false, scrollTop: 0 }

function request(title = HEADLINE) {
  return {
    interactionId: 'auth-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title,
    message: 'Session workspace: .',
    purpose: 'authorization',
    scopeKey: {
      requester: 'Project Actions',
      requesterId: 'openwaggle:project-actions',
      capability: 'actions.execute',
      resource: 'action-1',
    },
  } satisfies AgentLoopInteraction
}

/** A short chat's transcript and dock, as `ChatPanel` and `ChatComposerDock` hold them. */
function chat(title?: string) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
      <div data-chat-panel-main="">
        <div data-chat-transcript-area="" />
        <div data-chat-dock="" style={{ overflowY: 'auto' }}>
          <AgentInteractionComposerPrompt
            interactions={[request(title)]}
            onRespond={() => Promise.resolve()}
            projectName="qa-proj"
          />
        </div>
      </div>
    </ChatSurfaceSizeContext>
  )
}

/** The chat with its request, which arrives opened. */
function arrive(title?: string) {
  const view = render(chat(title))
  Object.defineProperty(view.container.querySelector('[data-chat-dock]'), 'scrollTop', {
    get: () => layout.scrollTop,
    set: (value: number) => {
      layout.scrollTop = value
    },
  })
  return view
}

/** The chat with its request hidden and opened again with Review, which focuses its question. */
function openRequest(title?: string) {
  const view = arrive(title)
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  return view
}

/** The box of a question in the body, and its card's, with `layout.above`; else the dock's top. */
function placed(element: HTMLElement) {
  const inBody = !element
    .closest('[data-request-ribbon]')
    ?.querySelector('[data-docked-header] [data-docked-card-title]')
  if (!layout.above || !inBody) {
    return new DOMRect(0, 0, 300, element.matches('[data-docked-card-title]') ? layout.question : 0)
  }
  const top = (element.matches('[data-docked-card-title]') ? -23 : -58) - layout.scrollTop
  if (element.matches('[data-docked-card-title]')) return new DOMRect(0, top, 300, layout.question)
  return new DOMRect(0, element.matches('[data-request-ribbon]') ? top : 0, 300, 0)
}

function heightOf(element: HTMLElement) {
  if (element.matches('[data-docked-header]')) {
    return KIND + (element.querySelector('[data-docked-card-title]') ? layout.question : 0)
  }
  if (element.matches('[data-docked-actions]')) return DECISIONS
  if (element.matches('[data-docked-card-title]')) return layout.question
  if (element.matches('[data-request-details]')) return DETAILS
  return 0
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', deliveringResizeObserver(TIGHT))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    return heightOf(this)
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(
    this: HTMLElement,
  ) {
    if (this.matches('[data-chat-dock]')) return new DOMRect(0, 0, 300, layout.dock)
    if (this.matches('[data-chat-transcript-area]')) {
      return new DOMRect(0, 0, 300, layout.transcript)
    }
    return placed(this)
  })
  Object.assign(layout, {
    transcript: 0,
    dock: TIGHT,
    question: QUESTION,
    above: false,
    scrollTop: 0,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
  document.head.querySelector('[data-test-line-height]')?.remove()
})

function question() {
  return screen.getByText(HEADLINE)
}

function heading() {
  return screen.getByText('Needs decision').closest('[data-docked-header]')
}

/** Lays the chat out with `dock` pixels for the dock and reports the new size to the observers. */
async function resizeDock(dock: number) {
  layout.dock = dock
  await act(async () => resizeObservedTo(dock))
}

describe('an opened request question in a short chat', () => {
  it('scrolls with its body where pinning it leaves Details no whole row, keeping the focus Review gave it', () => {
    openRequest()

    expect(heading()).not.toContainElement(question())
    expect(question().closest('[data-request-ribbon]')).toBeTruthy()
    expect(document.activeElement).toBe(question())
    expect(question()).not.toHaveClass('line-clamp-3')
    expect(question()).not.toHaveAttribute('title')
  })

  // Opening revealed the question in the heading; moved to the body, it was above the dock's top.
  it('shows its question from the card top once it moves to the body, as Review showed it', () => {
    layout.above = true

    openRequest()

    expect(heading()).not.toContainElement(question())
    expect(layout.scrollTop).toBe(-58)
  })

  it('leaves the dock where the user scrolled it as the card renders again, focus still on its question', () => {
    layout.above = true
    const view = openRequest()
    // Scrolled back to the dock's bottom end, the question above its top again.
    layout.scrollTop = 0

    view.rerender(chat())

    expect(document.activeElement).toBe(question())
    expect(layout.scrollTop).toBe(0)
  })

  it('pins with its heading where Details keeps a whole row, at most three lines with the whole question as its title', () => {
    layout.dock = ROOMY

    openRequest()

    expect(heading()).toContainElement(question())
    expect(question()).toHaveClass('line-clamp-3')
    expect(question()).toHaveAttribute('title', HEADLINE)
    expect(document.activeElement).toBe(question())
  })

  it('moves between its heading and its body as the dock shrinks and grows, focus going with it', async () => {
    layout.dock = ROOMY
    openRequest()

    await resizeDock(TIGHT)
    expect(heading()).not.toContainElement(question())
    expect(document.activeElement).toBe(question())

    await resizeDock(ROOMY)
    expect(heading()).toContainElement(question())
    expect(document.activeElement).toBe(question())

    await resizeDock(TIGHT)
    expect(heading()).not.toContainElement(question())
  })

  // It arrives opened in a short chat, and leaves focus where the user was typing.
  it('pins its question with its heading as it arrives, focus left where it was', () => {
    layout.dock = ROOMY

    arrive()

    expect(heading()).toContainElement(question())
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves focus on a decision as its question moves', async () => {
    layout.dock = ROOMY
    openRequest()
    const decision = screen.getByRole('button', { name: 'Continue without' })
    decision.focus()

    await resizeDock(TIGHT)

    expect(heading()).not.toContainElement(question())
    expect(document.activeElement).toBe(decision)
  })

  // A notice takes the transcript's room from the dock, not from the room they share: the
  // question stays where it is as one comes and goes.
  it('stays pinned while a notice takes part of the dock room', () => {
    Object.assign(layout, { transcript: 46, dock: ROOMY - 46 })

    openRequest()

    expect(heading()).toContainElement(question())
  })

  // An extension's long title: pinned, it shows three lines, so it counts as three.
  it('counts a long question at the three lines it shows pinned', () => {
    const style = document.createElement('style')
    style.setAttribute('data-test-line-height', '')
    style.textContent = '[data-docked-card-title] { line-height: 16px; }'
    document.head.append(style)
    // Three 16px lines and Details fit, the question unclamped (100px) would not.
    Object.assign(layout, { question: 100, dock: KIND + DECISIONS + 48 + DETAILS })

    openRequest()

    expect(heading()).toContainElement(question())
  })
})
