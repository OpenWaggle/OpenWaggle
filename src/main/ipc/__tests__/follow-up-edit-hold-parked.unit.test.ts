import { describe, expect, it, vi } from 'vitest'
import {
  FollowUpEditHoldWindowLeases,
  PARKED_HOLD_DEADLINE_MS,
  type WindowFollowUpEditHold,
} from '../follow-up-edit-hold-window-leases'

/*
 * A hold parked when its pop-out closed ends. It goes to the page that takes its Session's drafts,
 * or is released when no draft names it, or when its Session is gone, and at a deadline when
 * nothing takes it.
 */
const POP_OUT_PAGE = 7
const MAIN_PAGE = 3
const NAMED: WindowFollowUpEditHold = { sessionId: 's1', followUpId: 'f1', holdId: 'named' }
const UNNAMED: WindowFollowUpEditHold = { sessionId: 's1', followUpId: 'f2', holdId: 'unnamed' }
const OTHER: WindowFollowUpEditHold = { sessionId: 's2', followUpId: 'f3', holdId: 'other' }
const alwaysSamePage = () => true

function harness(hostHas: (hold: WindowFollowUpEditHold) => boolean = () => true) {
  const gone = new Map<number, () => void>()
  const ticks: (() => void)[] = []
  const clock = { now: 1_000_000 }
  const dependencies = {
    renew: vi.fn(async (hold: WindowFollowUpEditHold) => hostHas(hold)),
    release: vi.fn(async (_hold: WindowFollowUpEditHold) => undefined),
    watchWindow: vi.fn((windowId: number, onGone: () => void) => {
      gone.set(windowId, onGone)
    }),
    repeat: vi.fn((callback: () => void) => {
      ticks.push(callback)
      return () => undefined
    }),
    now: () => clock.now,
  }
  const leases = new FollowUpEditHoldWindowLeases(dependencies)
  const tick = () => leases.renewAll()
  return { leases, dependencies, gone, ticks, clock, tick }
}

/** A pop-out's page held these, then closed: they are parked. */
function parked(holds: readonly WindowFollowUpEditHold[], test = harness()) {
  for (const hold of holds) test.leases.track(POP_OUT_PAGE, hold)
  test.leases.park(POP_OUT_PAGE)
  return test
}

describe('a parked Follow-up edit hold', () => {
  it('goes to the page that took its drafts, and ends with that page', async () => {
    const { leases, dependencies, gone } = parked([NAMED])

    await leases.handOverParked(MAIN_PAGE, 's1', 'named', alwaysSamePage)

    expect(leases.heldBy(MAIN_PAGE)).toEqual([NAMED])
    expect(dependencies.release).not.toHaveBeenCalled()
    // (a) The main window reloads before its composer adopts the edit: the hold ends.
    gone.get(MAIN_PAGE)?.()
    await vi.waitFor(() => expect(dependencies.release).toHaveBeenCalledWith(NAMED))
  })

  // (b) A hung pop-out, or an edit begun in its last moment, parks a hold no draft names.
  it('is released when the drafts that were taken name another hold, or none', async () => {
    const { leases, dependencies } = parked([NAMED, UNNAMED, OTHER])

    await leases.handOverParked(MAIN_PAGE, 's1', 'named', alwaysSamePage)

    expect(dependencies.release).toHaveBeenCalledExactlyOnceWith(UNNAMED)
    expect(leases.heldBy(MAIN_PAGE)).toEqual([NAMED])

    await leases.handOverParked(MAIN_PAGE, 's2', undefined, alwaysSamePage)
    expect(dependencies.release).toHaveBeenLastCalledWith(OTHER)
  })

  // A returned Follow-up edit gave way to the main window's own as the Session popped out again:
  // its hold alone ends, and the Session's other parked holds wait for their drafts.
  it('is released by itself when no draft names it any more', async () => {
    const { leases, dependencies } = parked([NAMED, UNNAMED, OTHER])

    await leases.releaseParked('s1', 'unnamed')

    expect(dependencies.release).toHaveBeenCalledExactlyOnceWith(UNNAMED)
    await leases.handOverParked(MAIN_PAGE, 's1', 'named', alwaysSamePage)
    expect(leases.heldBy(MAIN_PAGE)).toEqual([NAMED])
    expect(dependencies.release).toHaveBeenCalledOnce()
  })

  // The window reloaded before the naming was handled. Its page has no draft to adopt the hold, so
  // the hold is released instead of tied to that page.
  it('is released when the page that read the drafts is gone', async () => {
    const { leases, dependencies } = parked([NAMED])

    await leases.handOverParked(MAIN_PAGE, 's1', 'named', () => false)

    expect(leases.heldBy(MAIN_PAGE)).toEqual([])
    expect(dependencies.release).toHaveBeenCalledExactlyOnceWith(NAMED)
  })

  // (c) Nothing takes the drafts: the main window stays closed.
  it('is released at its deadline, and renewed until then', async () => {
    const test = parked([NAMED])

    test.clock.now += PARKED_HOLD_DEADLINE_MS - 1
    await test.tick()
    expect(test.dependencies.renew).toHaveBeenCalledWith(NAMED)
    expect(test.dependencies.release).not.toHaveBeenCalled()

    test.clock.now += 1
    test.dependencies.renew.mockClear()
    await test.tick()
    expect(test.dependencies.release).toHaveBeenCalledExactlyOnceWith(NAMED)
    expect(test.dependencies.renew).not.toHaveBeenCalled()
  })

  // The Host lost a parked hold; renewing it finds out and lets its queue deliver.
  it('is forgotten and released when the Host no longer has it', async () => {
    const test = parked(
      [NAMED, OTHER],
      harness((hold) => hold !== NAMED),
    )

    await test.tick()

    expect(test.dependencies.release).toHaveBeenCalledExactlyOnceWith(NAMED)
    await test.leases.handOverParked(MAIN_PAGE, 's1', 'named', alwaysSamePage)
    expect(test.leases.heldBy(MAIN_PAGE)).toEqual([])
  })

  it('is adopted by a composer before the drafts are named taken, and not released then', async () => {
    const { leases, dependencies } = parked([NAMED])

    await leases.adopt(MAIN_PAGE, NAMED, () => true)
    await leases.handOverParked(MAIN_PAGE, 's1', 'named', alwaysSamePage)

    expect(leases.heldBy(MAIN_PAGE)).toEqual([NAMED])
    expect(dependencies.release).not.toHaveBeenCalled()
  })
})

// At Quit, windows close after the runtime is gone.
it('releases nothing once the app is quitting; the Host lets the leases expire', async () => {
  const quitting = { now: false }
  const release = vi.fn(async (_hold: WindowFollowUpEditHold) => undefined)
  const gone = new Map<number, () => void>()
  const leases = new FollowUpEditHoldWindowLeases({
    renew: async () => true,
    release,
    watchWindow: (windowId, onGone) => void gone.set(windowId, onGone),
    repeat: () => () => undefined,
    quitting: () => quitting.now,
  })
  leases.track(POP_OUT_PAGE, NAMED)
  leases.track(MAIN_PAGE, OTHER)

  quitting.now = true
  gone.get(POP_OUT_PAGE)?.()
  await leases.releaseParked('s2')
  expect(release).not.toHaveBeenCalled()

  quitting.now = false
  gone.get(MAIN_PAGE)?.()
  await vi.waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(OTHER))
})
