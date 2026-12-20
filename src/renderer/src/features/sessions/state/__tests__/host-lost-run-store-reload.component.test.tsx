import { SessionBranchId, SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = SessionId('session-watched')
const STORAGE_KEY = 'openwaggle:host-lost-run-watched-since'

/** The store as a freshly loaded page has it: a reload evaluates its module again. */
async function loadStore() {
  vi.resetModules()
  const { useHostLostRunStore } = await import('../host-lost-run-store')
  return useHostLostRunStore
}

/*
 * Review of #663: `watchedSince` lived in renderer memory, so after a reload of the window the
 * interrupted card of a Run whose Host stopped while the window was open said OpenWaggle closed.
 */
describe('when this window first saw each Session run, across a reload', () => {
  beforeEach(() => window.sessionStorage.clear())
  afterEach(() => vi.useRealTimers())

  it('is still known to the page that loads after a reload', async () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] })
    const before = await loadStore()
    before.getState().markWatched(SESSION_ID)

    const after = await loadStore()

    expect(after.getState().watchedSince).toEqual(new Map([[SESSION_ID, 1_000]]))
  })

  it('keeps the first time it saw the Session run when it sees it again', async () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] })
    const before = await loadStore()
    before.getState().markWatched(SESSION_ID)
    vi.setSystemTime(5_000)

    const after = await loadStore()
    after.getState().markWatched(SESSION_ID)

    expect(after.getState().watchedSince.get(SESSION_ID)).toBe(1_000)
  })

  it('keeps the branch of a dismissed Run lost with its Host until the Session runs again', async () => {
    const before = await loadStore()
    before.getState().markDismissed(SESSION_ID, SessionBranchId('branch-1'))

    const after = await loadStore()
    expect(after.getState().dismissedBranches).toEqual(
      new Map([[SESSION_ID, SessionBranchId('branch-1')]]),
    )
    after.getState().clear(SESSION_ID)

    expect((await loadStore()).getState().dismissedBranches).toEqual(new Map())
  })

  it.each([
    ['is not JSON', '{'],
    ['is not an object', '[1]'],
    ['holds a time that is not a number', JSON.stringify({ [SESSION_ID]: 'soon' })],
  ])('starts empty when what was kept %s', async (_label, stored) => {
    window.sessionStorage.setItem(STORAGE_KEY, stored)

    const store = await loadStore()

    expect(store.getState().watchedSince).toEqual(new Map())
  })
})
