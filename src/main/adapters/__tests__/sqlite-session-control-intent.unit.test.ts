import { describe, expect, it } from 'vitest'
import { decodeFollowUpIntent, decodeRunIntent } from '../sqlite-session-control-intent'

const visualizationCheck = {
  round: 2,
  sources: [{ sourcePath: '/work/chart.html', title: 'Chart' }],
}

function stored(extra: { readonly visualizationCheck?: object } = {}) {
  return JSON.stringify({
    text: 'Visualization check failed: Chart',
    attachmentIds: [],
    callerId: 'local-user',
    acceptedAt: 1,
    idempotencyKey: 'visualization-check:run-1',
    visualizationCheck,
    ...extra,
  })
}

describe('a stored Visualization check fix intent', () => {
  it('keeps its marker whether it waits in the queue or starts as a Run', () => {
    expect(decodeFollowUpIntent(stored()).visualizationCheck).toEqual(visualizationCheck)
    expect(decodeRunIntent(stored()).visualizationCheck).toEqual(visualizationCheck)
  })

  it('refuses a round beyond the limit, so a stored marker cannot start a longer chain', () => {
    expect(() =>
      decodeFollowUpIntent(stored({ visualizationCheck: { ...visualizationCheck, round: 3 } })),
    ).toThrow()
  })
})
