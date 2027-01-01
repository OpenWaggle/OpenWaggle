import { afterEach, describe, expect, it } from 'vitest'
import {
  beginCloneOperation,
  endCloneOperation,
  forgetEarlyCloneCancellation,
} from '../../services/git/repository-clone'
import {
  cancelTrackedOrForegroundClone,
  resetLiveBackgroundCloneTrackerForTests,
} from '../repository-clone-background-start'

afterEach(() => {
  resetLiveBackgroundCloneTrackerForTests()
})

describe('cancelTrackedOrForegroundClone', () => {
  it('cancels the git of a foreground clone the tracker does not know (story 69)', () => {
    const active = beginCloneOperation('foreground-1')

    expect(cancelTrackedOrForegroundClone('foreground-1')).toBe(true)

    expect(active.cancelled).toBe(true)
    expect(active.controller.signal.aborted).toBe(true)
    endCloneOperation('foreground-1', active)
  })

  it('remembers a cancel of an untracked clone that has not begun yet', () => {
    expect(cancelTrackedOrForegroundClone('foreground-2')).toBe(false)

    const active = beginCloneOperation('foreground-2')
    expect(active.cancelled).toBe(true)
    endCloneOperation('foreground-2', active)
    forgetEarlyCloneCancellation('foreground-2')
  })
})
