import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type ChatSurfaceSize, ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * An opened question reads in full, its choices too, and in a small chat its heading and buttons
 * stay in view while the rest scrolls between them.
 */
const TITLE =
  'Which way should the refactor of the session pop-out placement go before the release?'
const LONG_CHOICE =
  'Keep the saved place exactly as the user left it, even partly off screen, and only clamp the size'

function question(choices: readonly string[]) {
  return {
    interactionId: 'select-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'select',
    source: 'pi-ui',
    createdAt: 1,
    title: TITLE,
    choices: [...choices],
  } satisfies AgentLoopInteraction
}

function renderQuestion(
  interaction: AgentLoopInteraction,
  size: ChatSurfaceSize,
  onRespond = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <ChatSurfaceSizeContext value={size}>
      <AgentInteractionComposerPrompt interactions={[interaction]} onRespond={onRespond} />
    </ChatSurfaceSizeContext>,
  )
  return onRespond
}

/** A field 200px wide, with text 7px a character: jsdom lays nothing out. */
function layOutTextAt7PxACharacter() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure(
    this: HTMLElement,
  ) {
    return new DOMRect(0, 0, (this.textContent ?? '').length * 7, 16)
  })
}

const ROOMY = { narrow: false, short: false } as const
const NARROW = { narrow: true, short: false } as const

afterEach(() => {
  vi.restoreAllMocks()
})

describe('an opened question', () => {
  it('shows its whole headline, wrapping, and scrolls it past 10rem in a roomy chat', () => {
    renderQuestion(question(['main', 'develop']), ROOMY)

    const headline = screen.getByText(TITLE)
    expect(headline.className).not.toContain('truncate')
    expect(headline.parentElement).toHaveClass('wrap-anywhere', 'max-h-40', 'overflow-y-auto')
  })

  it('pins its heading at the dock top in a small chat, with the headline under it', () => {
    renderQuestion(question(['main', 'develop']), NARROW)

    const heading = screen.getByText('Waiting for you').closest('[data-docked-header]')
    expect(heading).toHaveClass('sticky', 'top-0')
    expect(heading?.contains(screen.getByText(TITLE))).toBe(false)
    // The dock scrolls in a small chat: the headline scrolls with it, not on its own.
    expect(screen.getByText(TITLE).parentElement).not.toHaveClass('max-h-40')
  })

  it('keeps a select where its choices fit', () => {
    layOutTextAt7PxACharacter()
    renderQuestion(question(['main', 'develop']), ROOMY)

    expect(screen.getByRole('combobox', { name: TITLE })).toBeTruthy()
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
  })

  it('lists its choices in full where a select would cut one, and answers with the one picked', () => {
    layOutTextAt7PxACharacter()
    const onRespond = renderQuestion(question(['main', LONG_CHOICE]), ROOMY)

    expect(screen.queryByRole('combobox')).toBeNull()
    const choices = within(screen.getByRole('group', { name: TITLE })).getAllByRole('radio')
    expect(choices).toHaveLength(2)
    expect(screen.getByText(LONG_CHOICE).className).not.toContain('truncate')

    fireEvent.click(screen.getByRole('radio', { name: LONG_CHOICE }))
    fireEvent.click(screen.getByRole('button', { name: `Select for ${TITLE}` }))

    expect(onRespond).toHaveBeenCalledWith(expect.objectContaining({ interactionId: 'select-1' }), {
      kind: 'select',
      selected: LONG_CHOICE,
    })
  })

  // The layout check: opened from its line, the card focused its select, which the list then
  // replaced, and focus was left nowhere. The question arrives opened, so the user hid it first.
  it('keeps focus on the picked choice when its select turns into a list on opening', () => {
    layOutTextAt7PxACharacter()
    renderQuestion(question(['main', LONG_CHOICE]), { narrow: false, short: true })
    fireEvent.click(screen.getByRole('button', { name: 'Hide question' }))

    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))

    expect(screen.getByRole('radio', { name: 'main' })).toHaveFocus()
  })

  // The first radio took focus from a later one the user had checked.
  it('keeps focus on a later choice the user picked when the list replaces the select again', () => {
    layOutTextAt7PxACharacter()
    renderQuestion(question(['main', LONG_CHOICE]), { narrow: false, short: true })
    fireEvent.click(screen.getByRole('radio', { name: LONG_CHOICE }))

    fireEvent.click(screen.getByRole('button', { name: 'Hide question' }))
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))

    expect(screen.getByRole('radio', { name: LONG_CHOICE })).toHaveFocus()
  })

  // Capped in height, the list hid a checked later choice, which took focus.
  it('scrolls its list, and only its list, to the checked choice it focuses', () => {
    // A field 200px wide, text 7px a character; the list shows 100px of its 300px, and the checked
    // choice is at 150 to 190.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(
      this: HTMLElement,
    ) {
      if (this.tagName === 'FIELDSET') return new DOMRect(0, 0, 200, 100)
      if (this.tagName === 'LABEL' && this.textContent === LONG_CHOICE) {
        return new DOMRect(0, 150, 200, 40)
      }
      return new DOMRect(0, 0, (this.textContent ?? '').length * 7, 16)
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function height(
      this: HTMLElement,
    ) {
      return this.tagName === 'FIELDSET' ? 300 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function height(
      this: HTMLElement,
    ) {
      return this.tagName === 'FIELDSET' ? 100 : 0
    })
    const scrolled: string[] = []
    vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function scroll(
      this: Element,
      value: number,
    ) {
      scrolled.push(`${this.tagName} ${String(value)}`)
    })
    renderQuestion(question(['main', LONG_CHOICE]), { narrow: false, short: true })
    fireEvent.click(screen.getByRole('radio', { name: LONG_CHOICE }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide question' }))
    scrolled.length = 0

    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))

    expect(screen.getByRole('radio', { name: LONG_CHOICE })).toHaveFocus()
    expect(scrolled).toEqual(['FIELDSET 90'])
  })

  // A long list cut the composer in a roomy chat, and filled a 420px chat beside a right panel. It
  // is capped by `[data-choice-list]` in `globals.css` in every chat.
  it('marks its list for the cap on its height, in a roomy chat and a small one alike', () => {
    layOutTextAt7PxACharacter()
    const { unmount } = renderQuestionWith(ROOMY)
    expect(screen.getByRole('group', { name: TITLE })).toHaveAttribute('data-choice-list')
    unmount()

    renderQuestionWith(NARROW)
    expect(screen.getByRole('group', { name: TITLE })).toHaveAttribute('data-choice-list')
  })

  // Capped, the grid's rows shrank to a touch row's 2.5rem minimum, and a wrapped choice's text
  // spilled over its neighbours on a 320 × 568 page with touch.
  it('gives the capped list auto-rows-max, each row as tall as its text (the layout check measures it)', () => {
    layOutTextAt7PxACharacter()
    renderQuestionWith(NARROW)

    expect(screen.getByRole('group', { name: TITLE })).toHaveClass('auto-rows-max')
  })

  it('measures its choices again when the interface scale changes, the field as wide', async () => {
    let scale = 1
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure(
      this: HTMLElement,
    ) {
      return new DOMRect(0, 0, (this.textContent ?? '').length * 7 * scale, 16)
    })
    // 20 characters: 140px at 100%, inside the 152px the select leaves; 175px at 125%.
    renderQuestion(question(['main', 'a twenty letter line']), ROOMY)
    expect(screen.getByRole('combobox', { name: TITLE })).toBeTruthy()

    scale = 1.25
    // The scale is the root's font size, set on its style.
    await act(async () => {
      document.documentElement.style.setProperty('--interface-scale-probe', '1.25')
      await Promise.resolve()
    })

    expect(screen.queryByRole('combobox')).toBeNull()
    document.documentElement.removeAttribute('style')
  })
})

function renderQuestionWith(size: ChatSurfaceSize) {
  return render(
    <ChatSurfaceSizeContext value={size}>
      <AgentInteractionComposerPrompt
        interactions={[question(['main', LONG_CHOICE])]}
        onRespond={vi.fn().mockResolvedValue(undefined)}
      />
    </ChatSurfaceSizeContext>,
  )
}
