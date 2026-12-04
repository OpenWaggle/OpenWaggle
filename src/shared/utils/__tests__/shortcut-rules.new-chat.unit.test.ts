import { DEFAULT_SHORTCUT_RULES, SHORTCUT_DEFINITIONS } from '@shared/types/shortcuts'
import { resolveMatchingShortcutRule } from '@shared/utils/shortcut-rules'
import { describe, expect, it } from 'vitest'

const CONTEXT = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  modelPickerOpen: false,
}

function press(key: string, { alt }: { readonly alt: boolean }) {
  const event = {
    key,
    code: `Key${key.toUpperCase()}`,
    ctrlKey: false,
    metaKey: true,
    altKey: alt,
    shiftKey: false,
  }
  return resolveMatchingShortcutRule(event, DEFAULT_SHORTCUT_RULES, CONTEXT, true)?.rule.command
}

describe('the New chat shortcut (ADR 0075)', () => {
  it('starts a new Chat on Mod+Alt+N and keeps Mod+N on New session', () => {
    expect(press('n', { alt: true })).toBe('chats.new')
    expect(press('n', { alt: false })).toBe('chat.new')
  })

  it('is listed as New chat', () => {
    expect(SHORTCUT_DEFINITIONS.find((definition) => definition.command === 'chats.new')).toEqual(
      expect.objectContaining({ label: 'New chat', group: 'Navigation' }),
    )
  })
})
