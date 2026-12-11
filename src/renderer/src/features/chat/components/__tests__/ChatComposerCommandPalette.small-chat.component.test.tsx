import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatComposerCommandPalette } from '../ChatComposerCommandPalette'

vi.mock('@/features/command-palette/components', () => ({
  CommandPalette: () => <div aria-label="Slash command menu" role="menu" />,
}))

describe('the slash menu above the composer in a small chat', () => {
  // The layout check found the composer's frame giving way with the menu, and the pop-out at 125%
  // 420 x 400 pushed 27px of the composer out of the window.
  it('gives way before the composer, its own column shrinking first', () => {
    render(
      <ChatComposerCommandPalette
        onCloneToNewSession={vi.fn()}
        onForkToNewSession={vi.fn()}
        onSelectSkill={vi.fn()}
        onStartWaggle={vi.fn()}
        open
        slashSkills={[]}
      />,
    )

    expect(screen.getByRole('menu', { name: 'Slash command menu' }).parentElement).toHaveClass(
      'chat-small:min-h-0',
      'chat-small:shrink-1000',
    )
  })
})
