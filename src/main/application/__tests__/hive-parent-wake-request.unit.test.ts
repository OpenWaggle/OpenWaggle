import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  installHiveParentWakeHandler,
  requestHiveParentWake,
  requestHiveParentWakesAfterRecovery,
} from '../hive-parent-wake-request'

describe('Hive wake requests', () => {
  // Startup recovery runs before the Host installs the wake handler; a wake it asked for about a
  // lost Worker Run was dropped (ADR 0030, amended 2026-12-14).
  it('holds recovery wakes until the handler is installed, once each', async () => {
    await Effect.runPromise(requestHiveParentWakesAfterRecovery(['queen', 'queen', 'other']))
    const requested: string[] = []
    const release = installHiveParentWakeHandler((request) => {
      requested.push(request.parentSessionId)
    })
    try {
      expect(requested).toEqual(['queen', 'other'])
      await Effect.runPromise(requestHiveParentWakesAfterRecovery(['later']))
      expect(requested).toEqual(['queen', 'other', 'later'])
    } finally {
      release()
    }
    const again: string[] = []
    const releaseAgain = installHiveParentWakeHandler((request) => {
      again.push(request.parentSessionId)
    })
    releaseAgain()
    expect(again).toEqual([])
  })

  it('drops an ordinary request made while no handler is installed', async () => {
    await Effect.runPromise(requestHiveParentWake({ parentSessionId: 'queen' }))
    const requested: string[] = []
    const release = installHiveParentWakeHandler((request) => {
      requested.push(request.parentSessionId)
    })
    release()
    expect(requested).toEqual([])
  })
})
