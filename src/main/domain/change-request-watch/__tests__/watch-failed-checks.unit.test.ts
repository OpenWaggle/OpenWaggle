import { describe, expect, it } from 'vitest'
import { comment, type FakeRequest, fakeRequest, touch, watchHarness } from './watch-test-support'

type WakeKind = 'failed' | 'passed' | 'comment'

const FIX = 'Fix what this branch broke'

/** What each wake brings: a push whose check failed or passed, or a reviewer's comment. */
function bring(request: FakeRequest, kind: WakeKind, index: number) {
  if (kind === 'comment') {
    request.comments.push(comment('reviewer', `Remark ${index}`))
    touch(request)
    return
  }
  request.headCommit = `head${index}`
  request.checks[0] = { id: 'ci', name: 'CI', status: kind }
}

function times(count: number, kind: WakeKind) {
  return Array.from({ length: count }, () => kind)
}

/** Drives one wake per entry, and answers which wakes ended the watch, counted from 1. */
async function endingWakes(kinds: readonly WakeKind[]) {
  const request = fakeRequest({
    checks: [{ id: 'ci', name: 'CI', status: 'pending' }],
    logs: { ci: 'expected 2, got 3' },
  })
  const harness = watchHarness('closed', request)
  await harness.poll()
  const ends: number[] = []
  let last = ''
  for (const [index, kind] of kinds.entries()) {
    bring(request, kind, index)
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
  ])('stops at the tenth wake in a row that brings a failed check: $case', async (row) => {
    const { ends } = await endingWakes(row.kinds)
    expect(ends).toEqual(row.ends)
  })

  it('says in its last message why it stopped, and asks for no other fix', async () => {
    const { last } = await endingWakes(times(10, 'failed'))
    expect(last).toContain('expected 2, got 3')
    expect(last).toContain(
      'The last 10 messages of this watch each brought a failed check, with no passing run between them, so the watch has stopped.',
    )
    expect(last).toContain('no more messages will come from it')
    expect(last).toContain('start a new watch with pull_request_watch')
    expect(last).toContain('do not push another fix because of this one')
    expect(last).not.toContain(FIX)
  })

  it('says only that the request merged when its tenth failed check comes with the merge', async () => {
    const { harness, request } = await endingWakes(times(9, 'failed'))
    bring(request, 'failed', 10)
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

    bring(request, 'failed', 1)
    await harness.poll()
    expect(harness.wake()?.text).toContain('## Checks that failed')
  })
})
