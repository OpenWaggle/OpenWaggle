import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type ChatSurfaceSize, ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * `docs/specs/session-pop-out.md`, "The chat surface at small sizes": a request that holds the Run
 * arrives opened in a short chat too. Hidden, it is one line, which says what it is and decides
 * nothing.
 */
const HEADLINE = 'Allow action start?'
const TOOL = 'Project Actions'
const DESCRIPTION = `Needs decision. ${TOOL}: ${HEADLINE}`

function actionStartRequest() {
  return {
    interactionId: 'auth-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title: HEADLINE,
    message: 'Session workspace: .',
    purpose: 'authorization',
    scopeKey: {
      requester: TOOL,
      requesterId: 'openwaggle:project-actions',
      capability: 'actions.execute',
      resource: 'action-1',
    },
  } satisfies AgentLoopInteraction
}

function editorQuestion() {
  return {
    interactionId: 'question-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'editor',
    source: 'pi-ui',
    createdAt: 1,
    title: 'Describe the change',
    prefill: 'A first draft',
  } satisfies AgentLoopInteraction
}

function promptFor(interaction: AgentLoopInteraction, size: ChatSurfaceSize) {
  return (
    <ChatSurfaceSizeContext value={size}>
      <AgentInteractionComposerPrompt
        interactions={[interaction]}
        onRespond={() => Promise.resolve()}
        projectName="qa-proj"
      />
    </ChatSurfaceSizeContext>
  )
}

function renderIn(size: ChatSurfaceSize) {
  return render(promptFor(actionStartRequest(), size))
}

const SHORT = { narrow: true, short: true } as const

/** The request hidden to its line with Hide, as the user does. */
function renderHidden() {
  const view = renderIn(SHORT)
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  return view
}

describe('an Authorization request in a short chat', () => {
  // It arrived as a line with Review, which the maintainer saw and replaced: the decisions show
  // without a click, and focus stays where the user was typing.
  it('arrives opened, its decisions in view and focus left where it was', () => {
    renderIn(SHORT)

    expect(screen.queryByRole('region', { name: DESCRIPTION })).toBeNull()
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide request' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(document.activeElement).toBe(document.body)
  })

  // Each request is a card of its own: Hide holds for that one only.
  it('arrives opened again as the next request, once the user hid the one before', () => {
    const { rerender } = renderHidden()

    rerender(promptFor({ ...actionStartRequest(), interactionId: 'auth-2' }, SHORT))

    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
  })

  it('stays hidden once the user hides it, as long as it waits', () => {
    const { rerender } = renderHidden()

    rerender(promptFor(actionStartRequest(), SHORT))

    expect(screen.getByRole('button', { name: 'Review' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull()
  })

  it('folds to one line naming the tool and the request headline, with Review only', () => {
    renderHidden()

    const line = screen.getByRole('region', { name: DESCRIPTION })
    expect(within(line).getByText(TOOL)).toBeTruthy()
    expect(within(line).getByText(HEADLINE)).toBeTruthy()
    expect(within(line).getByTitle(DESCRIPTION)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Review' }).getAttribute('aria-expanded')).toBe(
      'false',
    )
  })

  // The section and the line inside it both carried the same name.
  it('is named once for a screen reader', () => {
    renderHidden()

    expect(screen.getAllByLabelText(DESCRIPTION)).toHaveLength(1)
    expect(screen.queryByRole('group', { name: DESCRIPTION })).toBeNull()
  })

  // The tool gives way to the headline, which truncates last.
  it('lets the tool shrink away before the headline', () => {
    renderHidden()

    const tool = screen.getByText(TOOL)
    const headline = screen.getByText(HEADLINE)
    expect(tool).toHaveClass('basis-0', 'grow', 'min-w-0')
    expect(headline).not.toHaveClass('basis-0')
  })

  // On a 320 x 568 phone page at 125% Review's 5rem left "Allow action" 81px of the 86.5 it needs.
  it('lets Review take only its words in a small chat, and Hide keep 5rem over its place', () => {
    renderHidden()
    expect(screen.getByRole('button', { name: 'Review' })).toHaveClass(
      'min-w-20',
      'chat-small:min-w-0',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    const hide = screen.getByRole('button', { name: 'Hide request' })
    expect(hide).toHaveClass('min-w-20')
    expect(hide).not.toHaveClass('chat-small:min-w-0')
  })

  // Its words' 91px there still left "Allow action" no room for the ellipsis. jsdom has no container
  // queries, so this checks that the line is the container Review's word measures.
  it('shows Review as its chevron alone in a line under 12rem, still named Review', () => {
    renderHidden()
    const review = screen.getByRole('button', { name: 'Review' })
    const word = within(review).getByText('Review')

    expect(word).toHaveClass('@max-[12rem]/docked-line:sr-only')
    expect(review.closest('section')).toHaveClass('@container/docked-line')
    expect(screen.getByRole('region', { name: DESCRIPTION })).toBe(review.closest('section'))
  })

  // Focus on the title, not on a decision, and a fold toggle where Review was, so a second click
  // folds the request rather than deciding it.
  it('opens the whole request on Review, with focus on its title and Hide where Review was', () => {
    renderHidden()

    fireEvent.click(screen.getByRole('button', { name: 'Review' }))

    expect(screen.queryByRole('region', { name: DESCRIPTION })).toBeNull()
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy()
    expect(document.activeElement).toHaveTextContent(HEADLINE)
    const actions = screen
      .getByRole('region', { name: HEADLINE })
      .querySelector('[data-docked-actions]')
    const hide = screen.getByRole('button', { name: 'Hide request' })
    expect(actions?.lastElementChild?.contains(hide)).toBe(true)
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    expect(hide).toHaveAttribute('data-docked-fold-toggle')
  })

  // An opened card can be folded again.
  it('folds again on Hide, with focus back on Review', () => {
    renderIn(SHORT)

    fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))

    expect(screen.getByRole('region', { name: DESCRIPTION })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review' }))
  })

  // The choice holds at any size, and so does the toggle's place.
  it('stays folded once the user folds it, and opens with its fold toggle in a roomy chat', () => {
    const { rerender } = renderHidden()

    rerender(promptFor(actionStartRequest(), { narrow: false, short: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))

    // Last in the card, at the bottom where Review was.
    const card = screen.getByRole('region', { name: HEADLINE })
    const actions = card.querySelector('[data-docked-actions]')
    expect(card.lastElementChild?.lastElementChild).toBe(actions)
    expect(actions?.lastElementChild).toContainElement(
      screen.getByRole('button', { name: 'Hide request' }),
    )
  })

  // The layout check: with a touch pointer, Hide was 26px tall, and its touch area ran past the
  // dock into the composer, which took its lower half.
  it('gives its fold toggle a touch-sized height, inside its decisions row', () => {
    renderIn(SHORT)

    expect(screen.getByRole('button', { name: 'Hide request' })).toHaveClass(
      'pointer-coarse:min-h-touch',
    )
  })

  // The decisions come last and stay pinned at the dock's bottom.
  // The kind of request scrolled out, leaving a headline without its label.
  // Under the kind alone, the question scrolled away in the smallest pop-out.
  it('pins what it is and its question at the dock top once opened, the question whole', () => {
    renderIn(SHORT)

    const heading = screen.getByText('Needs decision').closest('[data-docked-header]')
    expect(heading).toHaveClass('sticky', 'top-0')
    expect(heading?.textContent).toContain(TOOL)
    const headline = screen.getByText(HEADLINE)
    expect(heading).toContainElement(headline)
    expect(headline.className).not.toContain('truncate')
  })

  // Opening the queue above it scrolled the line out of the dock, so nothing in view said a
  // decision waited.
  it('marks its folded line for the bottom of a dock that scrolls, opaque over what scrolls under it (the layout check measures it)', () => {
    renderHidden()

    const line = screen.getByRole('region', { name: DESCRIPTION })
    expect(line).toHaveAttribute('data-request-folded')
    // Opaque: `globals.css` pins it while another card is open (the stylesheet test reads it).
    expect(line).toHaveClass('bg-bg')
  })

  it('pins its decisions below the details', () => {
    renderIn(SHORT)

    const card = screen.getByRole('region', { name: HEADLINE })
    const actions = card.querySelector('[data-docked-actions]')
    // Last on screen and in the page, so Tab reaches Details before the decisions: the card is a
    // column and the row is its last child.
    expect(card).toHaveClass('flex', 'flex-col')
    expect(actions).toHaveClass('sticky', 'bottom-0')
    // Marked, so `globals.css` gives it the card's end and a notice does not move it.
    expect(actions).toHaveAttribute('data-docked-actions', 'pinned')
    const buttons = within(card).getAllByRole('button')
    expect(buttons.indexOf(within(card).getByRole('button', { name: 'Details' }))).toBeLessThan(
      buttons.indexOf(within(card).getByRole('button', { name: 'Continue without' })),
    )
    // A sticky row holds only inside its parent's box, so its parent lends its children to the
    // card and is no box of its own. `flex` would win over `contents` in the stylesheet.
    expect(actions?.parentElement?.className.split(' ')).toEqual(['contents'])
    expect(
      within(card).getByRole('button', { name: 'Allow once' }).closest('[data-docked-actions]'),
    ).toBe(actions)
  })

  it('keeps Details open, and the Allow choices, when the card pins in a narrow chat', () => {
    const { rerender } = render(promptFor(actionStartRequest(), { narrow: false, short: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Allow…' }))

    rerender(promptFor(actionStartRequest(), { narrow: true, short: false }))

    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Allow…' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows whole in a chat that is not short', () => {
    renderIn({ narrow: true, short: false })

    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hide request' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy()
  })
})

describe('a question in a short chat', () => {
  it('arrives opened, its field in view and focus left where it was', () => {
    render(promptFor(editorQuestion(), SHORT))

    expect(screen.getByRole('textbox', { name: 'Describe the change' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  // Focus went to Submit, where Enter sent the prefilled text.
  it('opens with focus in its text', () => {
    render(promptFor(editorQuestion(), SHORT))
    fireEvent.click(screen.getByRole('button', { name: 'Hide question' }))

    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))

    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Describe the change' }),
    )
  })

  // A chat that became short folded the question and dropped the answer.
  it('keeps an answer being typed when the chat becomes short', () => {
    const { rerender } = render(promptFor(editorQuestion(), { narrow: false, short: false }))
    const text = screen.getByRole('textbox', { name: 'Describe the change' })
    fireEvent.focus(text)
    fireEvent.change(text, { target: { value: 'My answer' } })

    rerender(promptFor(editorQuestion(), SHORT))

    expect(screen.getByRole('textbox', { name: 'Describe the change' })).toHaveValue('My answer')
  })

  it('shows no fold toggle in a roomy chat for an answer being typed', () => {
    render(promptFor(editorQuestion(), { narrow: false, short: false }))

    fireEvent.focus(screen.getByRole('textbox', { name: 'Describe the change' }))

    expect(screen.queryByRole('button', { name: 'Hide question' })).toBeNull()
  })

  // It folded to its line, which asked for a click before the question showed again.
  it('stays opened when the chat becomes short before the user touched it', () => {
    const { rerender } = render(promptFor(editorQuestion(), { narrow: false, short: false }))

    rerender(promptFor(editorQuestion(), SHORT))

    expect(screen.getByRole('textbox', { name: 'Describe the change' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
  })
})
