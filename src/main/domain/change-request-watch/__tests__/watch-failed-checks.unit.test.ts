import { describe, expect, it } from 'vitest'
import { comment, type FakeRequest, fakeRequest, touch, watchHarness } from './watch-test-support'

type WakeKind = 'failed' | 'passed' | 'comment' | 'mixed'

const FIX = 'Fix what this branch broke'

/**
 * What each wake brings: a push whose required check failed or passed, a reviewer's comment, or
 * (`mixed`) a push whose required check passed and whose optional check failed on a later read,
 * both in one wake.
 */
async function bring(
  request: FakeRequest,
  kind: WakeKind,
  index: number,
  poll: () => Promise<unknown>,
) {
  if (kind === 'comment') {
    request.comments.push(comment('reviewer', `Remark ${index}`))
    touch(request)
    return
  }
  request.headCommit = `head${index}`
  if (kind !== 'mixed') {
    request.checks = [{ id: 'ci', name: 'CI', status: kind, required: true }]
    return
  }
  request.checks = [
    { id: 'ci', name: 'CI', status: 'passed', required: true },
    { id: 'lint', name: 'Optional lint', status: 'pending' },
  ]
  await poll()
  request.checks[1] = { id: 'lint', name: 'Optional lint', status: 'failed' }
}

function times(count: number, kind: WakeKind) {
  return Array.from({ length: count }, () => kind)
}

/** Drives one wake per entry, and answers which wakes ended the watch, counted from 1. */
async function endingWakes(kinds: readonly WakeKind[]) {
  const request = fakeRequest({
    checks: [{ id: 'ci', name: 'CI', status: 'pending', required: true }],
    logs: { ci: 'expected 2, got 3' },
  })
  const harness = watchHarness('closed', request)
  await harness.poll()
  const ends: number[] = []
  let last = ''
  for (const [index, kind] of kinds.entries()) {
    await bring(request, kind, index, harness.poll)
    await harness.poll()
    const wake = harness.wake()
    if (wake?.ends === true) ends.push(index + 1)
    last = wake?.text ?? ''
  }
  return { ends, last, harness, request }
}

describe('a watch message about failed checks', () => {
  it('gives two failed checks of one name each its own log', async () => {
    const request = fakeRequest({
      checks: [
        { id: 'unit', name: 'test', status: 'pending' },
        { id: 'e2e', name: 'test', status: 'pending' },
      ],
      logs: { unit: 'unit suite: expected 2, got 3', e2e: 'browser suite: timed out' },
    })
    const harness = watchHarness('closed', request)
    await harness.poll()

    request.checks[0] = { id: 'unit', name: 'test', status: 'failed' }
    request.checks[1] = { id: 'e2e', name: 'test', status: 'failed' }
    await harness.poll()

    const text = harness.wake()?.text ?? ''
    expect(text).toContain('unit suite: expected 2, got 3')
    expect(text).toContain('browser suite: timed out')
  })

  it('ends the reason a log is missing with one period, whether the host ended it or not', async () => {
    const request = fakeRequest({
      checks: [
        { id: 'status', name: 'deploy', status: 'pending' },
        { id: 'job', name: 'lint', status: 'pending' },
      ],
      logDetails: {
        status: 'A commit status keeps no log on GitHub; open its page for details.',
        job: 'The log expired',
      },
    })
    const harness = watchHarness('closed', request)
    await harness.poll()

    request.checks[0] = { id: 'status', name: 'deploy', status: 'failed' }
    request.checks[1] = { id: 'job', name: 'lint', status: 'failed' }
    await harness.poll()

    const text = harness.wake()?.text ?? ''
    expect(text).toContain(
      'No log could be read: A commit status keeps no log on GitHub; open its page for details.\n',
    )
    expect(text).toContain('No log could be read: The log expired.\n')
    expect(text).not.toContain('..')
  })
})

describe('a watch whose checks keep failing', () => {
  it.each([
    { case: 'ten failed checks in a row', kinds: times(10, 'failed'), ends: [10] },
    {
      case: 'a wake of comments between them, which leaves the count as it is',
      kinds: [...times(5, 'failed'), 'comment' as const, ...times(5, 'failed')],
      ends: [11],
    },
    {
      case: 'a pass between them, which starts the count again',
      kinds: [...times(9, 'failed'), 'passed' as const, ...times(10, 'failed')],
      ends: [20],
    },
    {
      case: 'a pass and a failed optional check in one wake, which counts as a failure',
      kinds: [...times(9, 'failed'), 'mixed' as const],
      ends: [10],
    },
    { case: 'only such wakes', kinds: times(10, 'mixed'), ends: [10] },
  ])('stops at the tenth wake in a row that brings a failed check: $case', async (row) => {
    const { ends } = await endingWakes(row.kinds)
    expect(ends).toEqual(row.ends)
  })

  it('says in its last message why it stopped, and asks for no other fix', async () => {
    const { last } = await endingWakes(times(10, 'failed'))
    expect(last).toContain('expected 2, got 3')
    expect(last).toContain(
      'The last 10 messages of this watch about its checks each brought a failed check, so the watch has stopped.',
    )
    expect(last).toContain('no more messages will come from it')
    expect(last).toContain('start a new watch with pull_request_watch')
    expect(last).toContain('do not push another fix because of this one')
    expect(last).not.toContain(FIX)
  })

  it('says only that the request merged when its tenth failed check comes with the merge', async () => {
    const { harness, request } = await endingWakes(times(9, 'failed'))
    await bring(request, 'failed', 10, harness.poll)
    await harness.poll()
    request.state = 'merged'
    await harness.poll()

    const text = harness.wake()?.text ?? ''
    expect(text).toContain('## Merged')
    expect(text).toContain('This watch has ended.')
    expect(text).not.toContain('## The checks keep failing')
  })

  // A state stored before the count existed must still be read, or the watch would start over.
  it('keeps reading a state stored before it counted failed checks', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = watchHarness('closed', request)
    await harness.poll()
    const older = JSON.parse(harness.watch.stateJson ?? '{}')
    expect(older).toHaveProperty('failedCheckWakes')
    delete older.failedCheckWakes
    harness.watch.stateJson = JSON.stringify(older)

    await bring(request, 'failed', 1, harness.poll)
    await harness.poll()
    expect(harness.wake()?.text).toContain('## Checks that failed')
  })
})
