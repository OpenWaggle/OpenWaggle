import { TIME_UNIT } from '@shared/constants/time'
import { describe, expect, it } from 'vitest'
import {
  GIT_COMMIT_WAIT_LIMIT_MS,
  GIT_HANDOFF_WAIT_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
  GIT_STACKED_ACTION_WAIT_LIMIT_MS,
} from '../git-mutation-bounds'

const inMinutes = (ms: number) => ms / TIME_UNIT.ONE_MINUTE_MS

describe('how long a Git mutation waits for another OpenWaggle process', () => {
  it('is as long as its own Git may run', () => {
    expect({
      local: inMinutes(GIT_LOCAL_MUTATION_WAIT_LIMIT_MS),
      commit: inMinutes(GIT_COMMIT_WAIT_LIMIT_MS),
      stackedAction: inMinutes(GIT_STACKED_ACTION_WAIT_LIMIT_MS),
      handoff: inMinutes(GIT_HANDOFF_WAIT_LIMIT_MS),
    }).toEqual({ local: 5, commit: 15, stackedAction: 20, handoff: 15 })
  })
})
