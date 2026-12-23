import { describe, expect, it } from 'vitest'
import { fakeRequest, watchHarness } from './watch-test-support'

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
