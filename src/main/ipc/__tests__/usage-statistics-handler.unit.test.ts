import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UsageStatisticsHeardFrom } from '../../ports/usage-statistics-heard-from'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const saved: UsageStatisticsHeardFromAnswer[] = []

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    on: vi.fn(),
  },
}))

vi.mock('../../gui-runtime', () => {
  const provide = (effect: Effect.Effect<unknown, unknown, UsageStatisticsHeardFrom>) =>
    effect.pipe(
      Effect.provideService(UsageStatisticsHeardFrom, {
        question: () => Effect.succeed('ask'),
        answer: (answer) => Effect.sync(() => saved.push(answer)),
      }),
    )
  return {
    runGuiEffect: (effect: Effect.Effect<unknown, unknown, UsageStatisticsHeardFrom>) =>
      Effect.runPromise(provide(effect)),
    runGuiEffectExit: (effect: Effect.Effect<unknown, unknown, UsageStatisticsHeardFrom>) =>
      Effect.runPromiseExit(provide(effect)),
  }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import { registerUsageStatisticsHandlers } from '../usage-statistics-handler'

describe('usage statistics IPC handlers', () => {
  beforeEach(() => {
    handlers.clear()
    saved.length = 0
    registerUsageStatisticsHandlers()
  })

  it('answers whether to ask the onboarding question', async () => {
    expect(await handlers.get('app:get-usage-statistics-heard-from-question')?.({})).toBe('ask')
  })

  it('saves a fixed choice and refuses anything else before it reaches the file', async () => {
    const answer = handlers.get('app:answer-usage-statistics-heard-from')

    await answer?.({}, 'declined')
    await expect(answer?.({}, 'my cousin Bob')).rejects.toThrow()
    await expect(answer?.({}, { heard_from: 'github' })).rejects.toThrow()

    expect(saved).toEqual(['declined'])
  })
})
