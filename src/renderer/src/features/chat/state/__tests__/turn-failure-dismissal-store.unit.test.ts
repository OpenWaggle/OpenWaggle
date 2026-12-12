// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { dismissTurnFailures, turnFailureDismissals } from '../turn-failure-dismissal-store'

const STORAGE_KEY = 'openwaggle:dismissed-turn-failures:v1'

function stored() {
  const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
  return parsed
}

/** What another window (the main window or a Session pop-out) wrote to the shared storage. */
function writeFromOtherWindow(entries: readonly (readonly [string, number])[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }))
}

describe('turn failure dismissals', () => {
  afterEach(() => {
    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
  })

  it('keeps what another window dismissed when this one dismisses', () => {
    dismissTurnFailures('main-session', 10)
    // The pop-out dismissed its Session's card; this window had read storage before that.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        ['main-session', 10],
        ['popped-out', 20],
      ]),
    )

    dismissTurnFailures('main-session', 30)

    expect(stored()).toEqual([
      ['popped-out', 20],
      ['main-session', 30],
    ])
  })

  it("takes another window's dismissal when it writes", () => {
    writeFromOtherWindow([['popped-out', 20]])

    expect(turnFailureDismissals().get('popped-out')).toBe(20)
  })

  it('keeps the latest dismissals of a bounded number of Sessions', () => {
    for (let index = 0; index < 105; index += 1) {
      dismissTurnFailures(`session-${String(index)}`, index)
    }

    const dismissals = turnFailureDismissals()
    expect(dismissals.size).toBe(100)
    expect(dismissals.has('session-4')).toBe(false)
    expect(dismissals.get('session-104')).toBe(104)
  })

  it('reads unreadable entries as no dismissal', () => {
    writeFromOtherWindow([])
    localStorage.setItem(STORAGE_KEY, JSON.stringify([['ok', 5], ['bad', 'x'], 'junk']))
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }))

    expect([...turnFailureDismissals()]).toEqual([['ok', 5]])
  })
})
