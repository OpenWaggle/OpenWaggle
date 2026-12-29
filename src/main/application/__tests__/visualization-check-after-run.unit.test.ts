import { VISUALIZATION_CHECK_STATUS_EVENT } from '@shared/constants/visualization-check'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, describe, expect, it } from 'vitest'
import { sha256 } from '../../adapters/platform/hashing'
import { InlineVisualizationCheck } from '../../ports/inline-visualization-check'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { activeRuns } from '../active-session-runs'
import { checkVisualizationsAfterRun } from '../visualization-check-after-run'
import {
  installVisualizationCheckHandler,
  type VisualizationCheckRequest,
} from '../visualization-check-request'
import {
  CONTENTS,
  harness,
  OTHER_SOURCE,
  REPLY,
  SESSION,
  SOURCE,
} from './visualization-check-after-run.test-harness'

const allowed = () => Effect.succeed(undefined)

describe('Host Visualization check after a Run', () => {
  const releases: (() => void)[] = []
  const published: SessionHostEventPayload[] = []

  afterEach(() => {
    for (const release of releases.splice(0)) release()
    for (const sessionId of activeRuns.keys()) activeRuns.delete(sessionId)
    published.length = 0
  })

  function statuses() {
    return published.flatMap((payload) =>
      payload.kind === 'session-transport' &&
      payload.event.type === 'custom' &&
      payload.event.name === VISUALIZATION_CHECK_STATUS_EVENT
        ? [payload.event.value]
        : [],
    )
  }

  function setUp(options?: Parameters<typeof harness>[0]) {
    releases.push(installSessionHostEventPublisher((payload) => published.push(payload)))
    const subject = harness(options)
    // The fix Run settles like any Run: the coordinator asks for its check, and the test reads it.
    releases.push(
      installVisualizationCheckHandler((request) => subject.settleRequests.push(request)),
    )
    return subject
  }

  function run(
    subject: ReturnType<typeof harness>,
    request: Partial<VisualizationCheckRequest> = {},
    authority: Parameters<typeof checkVisualizationsAfterRun>[1] = allowed,
  ) {
    return Effect.runPromise(
      checkVisualizationsAfterRun(
        {
          sessionId: SESSION,
          runId: 'run-reply',
          callerId: 'local-user',
          finalResponse: REPLY,
          ...request,
        },
        authority,
      ).pipe(Effect.provide(subject.layer)),
    )
  }

  it('checks a referenced source the agent did not check, and queues nothing for a clean result', async () => {
    const subject = setUp({ checkResult: 'clean' })

    await run(subject)

    expect(subject.checked).toEqual([
      { sessionId: SESSION, sourcePath: SOURCE, title: 'Revenue chart' },
    ])
    expect(subject.mutations).toEqual([])
    expect(statuses()).toEqual([
      { sourcePath: SOURCE, state: 'checking' },
      { sourcePath: SOURCE, state: 'idle' },
    ])
  })

  it('asks wasChecked with the hash of the current bytes and checks nothing it answers yes to', async () => {
    const subject = setUp({ alreadyChecked: true })

    await run(subject)

    expect(subject.wasCheckedQueries).toEqual([sha256(CONTENTS, 'hex')])
    expect(subject.checked).toEqual([])
    expect(subject.mutations).toEqual([])
    expect(statuses()).toEqual([])
  })

  it('leaves a static-only result alone', async () => {
    const subject = setUp({ checkResult: 'static-only' })

    await run(subject)

    expect(subject.mutations).toEqual([])
    expect(statuses().at(-1)).toEqual({ sourcePath: SOURCE, state: 'idle' })
  })

  it('does nothing when the Host has no check engine', async () => {
    const subject = setUp({ withoutCheck: true })

    await run(subject)

    expect(subject.mutations).toEqual([])
    expect(statuses()).toEqual([])
  })

  it('queues one Host-authored Follow-up with the failure record, marked as the first round', async () => {
    const subject = setUp({ checkResult: 'failed' })

    await run(subject)
    await subject.ran

    expect(subject.mutations).toEqual(['local-user:follow-up'])
    expect(subject.executed).toHaveLength(1)
    const [intent] = subject.executed
    expect(intent).toMatchObject({
      callerId: 'local-user',
      idempotencyKey: 'visualization-check:run-reply',
      visualizationCheck: { round: 1, sources: [{ sourcePath: SOURCE, title: 'Revenue chart' }] },
    })
    expect(intent?.text).toContain('Visualization check failed: Revenue chart')
    expect(intent?.text).toContain('Chart is not defined')
    expect(statuses()).toEqual([
      { sourcePath: SOURCE, state: 'checking' },
      { sourcePath: SOURCE, state: 'fixing' },
    ])
  })

  it('waits behind an active Run like any Follow-up', async () => {
    const subject = setUp({ checkResult: 'failed', queueRunning: true })

    await run(subject)

    expect(subject.executed).toEqual([])
    expect(subject.queue()).toHaveLength(1)
    expect(subject.queue()[0]?.intent.visualizationCheck?.round).toBe(1)
    expect(statuses().at(-1)).toEqual({ sourcePath: SOURCE, state: 'fixing' })
  })

  it.each([
    { name: 'a person’s or an agent’s reply starts at round 1', fixRun: undefined, round: 1 },
    { name: 'the reply of a first-round fix gets a second round', fixRun: 1, round: 2 },
    { name: 'the reply of a second-round fix gets no third round', fixRun: 2, round: undefined },
  ])('$name', async ({ fixRun, round }) => {
    const subject = setUp({ checkResult: 'failed' })

    await run(subject, {
      ...(fixRun === undefined
        ? {}
        : { fixRun: { round: fixRun, sources: [{ sourcePath: SOURCE, title: 'Revenue chart' }] } }),
    })

    if (round === undefined) {
      expect(subject.mutations).toEqual([])
      // After the limit the visualization just shows: no "Fixing…" is left on it.
      expect(statuses().at(-1)).toEqual({ sourcePath: SOURCE, state: 'idle' })
      return
    }
    await subject.ran
    expect(subject.executed[0]?.visualizationCheck?.round).toBe(round)
  })

  it('ends the "Fixing…" of a fix Run’s sources when the Run settled without a new reference', async () => {
    const subject = setUp()

    await run(subject, {
      finalResponse: 'Fixed it, no picture this time.',
      fixRun: { round: 1, sources: [{ sourcePath: SOURCE }] },
    })

    expect(statuses()).toEqual([{ sourcePath: SOURCE, state: 'idle' }])
    expect(subject.checked).toEqual([])
  })

  it('checks each distinct source once and queues a single Follow-up for all that failed', async () => {
    const subject = setUp({ checkResult: 'failed' })
    const reply = `${REPLY}\n${REPLY}\nvisualize{"path":"${OTHER_SOURCE}"}`

    await run(subject, { finalResponse: reply })
    await subject.ran

    expect(subject.checked.map((input) => input.sourcePath)).toEqual([SOURCE, OTHER_SOURCE])
    expect(subject.mutations).toEqual(['local-user:follow-up'])
    expect(
      subject.executed[0]?.visualizationCheck?.sources.map((source) => source.sourcePath),
    ).toEqual([SOURCE, OTHER_SOURCE])
  })

  it('queues nothing, and leaves no status behind, when the caller may no longer message the Session', async () => {
    const subject = setUp({ checkResult: 'failed' })

    await run(subject, {}, () => Effect.succeed('profile_revoked'))

    expect(subject.mutations).toEqual([])
    expect(statuses().at(-1)).toEqual({ sourcePath: SOURCE, state: 'idle' })
  })

  it('clears “Checking…” when the check itself dies', async () => {
    releases.push(installSessionHostEventPublisher((payload) => published.push(payload)))
    const subject = harness()
    const dying = Layer.succeed(InlineVisualizationCheck, {
      check: () => Effect.die(new Error('browser crashed')),
      wasChecked: () => Effect.succeed(false),
    })

    await Effect.runPromise(
      checkVisualizationsAfterRun(
        { sessionId: SESSION, runId: 'run-reply', callerId: 'local-user', finalResponse: REPLY },
        allowed,
      ).pipe(Effect.provide(Layer.provideMerge(dying, subject.layer))),
    )

    expect(statuses()).toEqual([
      { sourcePath: SOURCE, state: 'checking' },
      { sourcePath: SOURCE, state: 'idle' },
    ])
  })

  it('clears “Fixing…” when reading the source dies on a fix Run', async () => {
    releases.push(installSessionHostEventPublisher((payload) => published.push(payload)))
    const subject = harness()
    const failingRead = Layer.succeed(
      InlineVisualizationService,
      fromPartial({
        prepareSession: () => Effect.succeed('/store'),
        readSource: () => Effect.die(new Error('disk offline')),
      }),
    )

    await Effect.runPromise(
      checkVisualizationsAfterRun(
        {
          sessionId: SESSION,
          runId: 'run-fix',
          callerId: 'local-user',
          finalResponse: REPLY,
          fixRun: { round: 1, sources: [{ sourcePath: SOURCE }] },
        },
        allowed,
      ).pipe(Effect.provide(Layer.provideMerge(failingRead, subject.layer))),
    )

    expect(statuses()).toEqual([{ sourcePath: SOURCE, state: 'idle' }])
  })

  // Regression: unreadable references (missing, invalid-path, too-large, read-failed) must still
  // reach check.check(...) so the Host queues the automatic fix Follow-up; only session-missing is
  // skipped.
  it.each(['missing', 'invalid-path', 'too-large', 'read-failed'] as const)(
    'checks unreadable reference (%s) and queues a fix Follow-up',
    async (unavailableReason) => {
      const subject = setUp({ checkResult: 'failed', unavailableReason })

      await run(subject)
      await subject.ran

      expect(subject.wasCheckedQueries).toEqual([])
      expect(subject.checked).toEqual([
        { sessionId: SESSION, sourcePath: SOURCE, title: 'Revenue chart' },
      ])
      expect(subject.mutations).toEqual(['local-user:follow-up'])
      expect(subject.executed[0]?.visualizationCheck?.round).toBe(1)
    },
  )

  it('skips checking when the source read reports session-missing', async () => {
    const subject = setUp({ checkResult: 'failed', unavailableReason: 'session-missing' })

    await run(subject)

    expect(subject.checked).toEqual([])
    expect(subject.mutations).toEqual([])
    expect(statuses()).toEqual([])
  })
})
