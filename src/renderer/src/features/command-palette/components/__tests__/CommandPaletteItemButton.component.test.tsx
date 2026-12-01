import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandPaletteItem } from '../../model'
import { CommandPaletteItemButton } from '../CommandPaletteItemButton'

/*
 * A Session item reads its Session ahead once it rests highlighted, by the pointer or the arrow
 * keys, so choosing it does not flash the chat's loading placeholders.
 */

function item(onIntent: () => void) {
  const entry: CommandPaletteItem = {
    id: 'session:a',
    label: 'Session A',
    icon: null,
    action: vi.fn(),
    onIntent,
  }
  return entry
}

function renderItem(entry: CommandPaletteItem, highlighted: boolean) {
  return (
    <CommandPaletteItemButton
      item={entry}
      highlighted={highlighted}
      index={0}
      onHighlightIndexChange={vi.fn()}
    />
  )
}

describe('CommandPaletteItemButton intent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs once the item has stayed highlighted, and not when the highlight moves on', () => {
    const onIntent = vi.fn()
    const entry = item(onIntent)
    const view = render(renderItem(entry, false))

    view.rerender(renderItem(entry, true))
    vi.advanceTimersByTime(50)
    view.rerender(renderItem(entry, false))
    vi.advanceTimersByTime(200)
    expect(onIntent).not.toHaveBeenCalled()

    view.rerender(renderItem(entry, true))
    vi.advanceTimersByTime(100)
    expect(onIntent).toHaveBeenCalledOnce()
  })
})
