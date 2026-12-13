import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it, vi } from 'vitest'
import { createPopOutCommandItems } from '../global-command-pop-out-items'

describe('the command palette’s Pop out session (docs/specs/session-pop-out.md, decision 16)', () => {
  const finish = (action: () => void) => action()

  it('pops out the viewed Session, and shows the key the user gave it', () => {
    const popOut = vi.fn()
    const settings = {
      ...DEFAULT_SETTINGS,
      shortcutBindings: {
        ...DEFAULT_SETTINGS.shortcutBindings,
        'session.popOut': { key: 'P', mod: true, alt: true },
      },
    }
    const [item] = createPopOutCommandItems({ sessionId: 'session-1', settings, finish, popOut })
    expect(item).toMatchObject({ label: 'Pop out session', section: 'Session' })
    expect(item?.trailing).not.toBe('Unassigned')
    item?.action()
    expect(popOut).toHaveBeenCalledExactlyOnceWith('session-1')
  })

  it('starts with no key, and offers nothing for a new session draft', () => {
    const popOut = vi.fn()
    const [item] = createPopOutCommandItems({
      sessionId: 'session-1',
      settings: DEFAULT_SETTINGS,
      finish,
      popOut,
    })
    expect(item?.trailing).toBe('Unassigned')
    expect(
      createPopOutCommandItems({ sessionId: null, settings: DEFAULT_SETTINGS, finish, popOut }),
    ).toEqual([])
  })
})
