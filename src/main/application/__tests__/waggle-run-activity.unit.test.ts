import type { WaggleConfig } from '@shared/types/waggle'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { requestedWaggleRunId } from '../../domain/session-control/root-session-project-reach'
import { runActivityOf } from '../agent-run/run-activity'
import { executeWaggleRun } from '../waggle-run-service'
import {
  resetWaggleRunServiceMocks,
  runMock,
  selectedModel,
  sessionId,
  TestLayer,
  waggleConfig,
} from './waggle-run-service.test-harness'

function runInput(config: WaggleConfig, runId: string, model = selectedModel) {
  return {
    sessionId,
    runId,
    payload: { text: 'Review the implementation', thinkingLevel: 'medium', attachments: [] },
    model,
    config,
    signal: new AbortController().signal,
    onEvent: () => undefined,
    onTurnEvent: () => undefined,
  } as const
}

describe('a Waggle Run’s live activity', () => {
  beforeEach(() => {
    resetWaggleRunServiceMocks()
  })

  // #667: a requested Waggle reports its progress under the classic Run it continues, and only
  // while it runs.
  it('tracks a requested Waggle’s activity under its Run only while it runs', async () => {
    let activityDuringRun: unknown
    runMock.mockImplementationOnce(() => {
      activityDuringRun = runActivityOf('run-classic')
    })
    const run = executeWaggleRun(runInput(waggleConfig, requestedWaggleRunId('run-classic'))).pipe(
      Effect.provide(TestLayer),
    )

    expect(runActivityOf('run-classic')).toBeUndefined()
    await Effect.runPromise(run)

    expect(activityDuringRun).toMatchObject({ assistantMessages: 0, toolCalls: 0 })
    expect(runActivityOf('run-classic')).toBeUndefined()
  })
})
