import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'

const { cancelStackedGitOperation, runConfirmedStackedGitAction } =
  await import('../stacked-action-run')

/*
 * The window sends a stacked action and its cancel on separate Host connections, so the cancel
 * can arrive first (ADR 0079). The action must then start cancelled, not run.
 */
describe('stacked action cancellation in the Session Host', () => {
  it('starts cancelled when its cancel arrived before it', async () => {
    expect(cancelStackedGitOperation('early-op')).toBe(false)

    const outcome = await Effect.runPromise(
      runConfirmedStackedGitAction({
        projectPath: '/tmp/repo-never-touched',
        options: { action: 'commit', commitMessage: 'Ship it', paths: ['a.txt'] },
        confirmedTargetIdentity: null,
        operationId: 'early-op',
        onProgress: () => undefined,
      }),
    )

    expect(outcome).toEqual({
      kind: 'ran',
      result: { ok: false, phase: 'commit', code: 'cancelled', message: 'Action cancelled.' },
    })
  })
})
