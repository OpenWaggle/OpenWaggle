import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasEnabledEscapeHandler } from '@/shared/hooks/useEscapeHotkey'
import { Button } from '../Button'
import { HoverCard } from '../HoverCard'

const OPEN_DELAY_MS = 350

function Card({ name }: { readonly name: string }) {
  return (
    <HoverCard
      label={`${name} card`}
      trigger={(props) => (
        <Button {...props} variant="unstyled">
          {name}
        </Button>
      )}
    >
      {() => <p>{`${name} content`}</p>}
    </HoverCard>
  )
}

function renderCards() {
  render(
    // A sidebar row names its Session in a `title`; its tooltip must not cover the card.
    <ul>
      <li title="A Session's title">
        <Card name="First" />
      </li>
      <li>
        <Card name="Second" />
      </li>
      <li>
        <Button variant="unstyled">Elsewhere</Button>
      </li>
    </ul>,
  )
  return {
    first: screen.getByRole('button', { name: 'First' }),
    second: screen.getByRole('button', { name: 'Second' }),
    elsewhere: screen.getByRole('button', { name: 'Elsewhere' }),
  }
}

const card = (name: string) => screen.queryByRole('group', { name: `${name} card` })

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('HoverCard and the keyboard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('closes on Escape while focus is on the trigger, and opens again on the next focus', () => {
    const { first, elsewhere } = renderCards()
    act(() => first.focus())
    expect(card('First')).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(card('First')).toBeNull()
    expect(first).toHaveFocus()

    act(() => elsewhere.focus())
    act(() => first.focus())
    expect(card('First')).not.toBeNull()
  })

  it('opens on keyboard focus after a press that dragged off the trigger', () => {
    const { first } = renderCards()
    // A press, then a drag off it: no focus came with it and no click followed.
    fireEvent.pointerDown(first)
    wait(0)

    act(() => first.focus())

    expect(card('First')).not.toBeNull()
  })

  it('leaves Escape to the Composer when the pointer opened it', () => {
    const { first } = renderCards()
    fireEvent.pointerEnter(first, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS)
    expect(card('First')).not.toBeNull()

    expect(hasEnabledEscapeHandler()).toBe(false)

    act(() => first.focus())
    expect(hasEnabledEscapeHandler()).toBe(true)
  })

  it('closes a pinned card when another one opens', () => {
    const { first, second } = renderCards()
    fireEvent.click(first)
    expect(card('First')).not.toBeNull()

    fireEvent.pointerEnter(second, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS)

    expect(card('Second')).not.toBeNull()
    expect(card('First')).toBeNull()
  })

  it('keeps the row’s title tooltip off the trigger and the card', () => {
    const { first } = renderCards()
    fireEvent.click(first)

    // The nearest `title` decides the tooltip; an empty one shows none.
    expect(first.closest('[title]')).toHaveAttribute('title', '')
    expect(screen.getByText('First content').closest('[title]')).toHaveAttribute('title', '')
  })
})
