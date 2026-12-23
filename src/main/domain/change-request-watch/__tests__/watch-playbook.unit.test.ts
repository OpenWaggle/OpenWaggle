import { describe, expect, it } from 'vitest'
import { fakeRequest, watchHarness } from './watch-test-support'

describe("a watch message's list of what to do", () => {
  it('tells the agent only what the changes call for', async () => {
    const request = fakeRequest({
      checks: [{ id: 'a', name: 'build', status: 'pending', required: true }],
    })
    const harness = watchHarness('closed', request)
    await harness.poll()

    request.checks[0] = { id: 'a', name: 'build', status: 'passed', required: true }
    await harness.poll()
    const passed = harness.wake()?.text ?? ''
    expect(passed).toContain('- The checks passed. Tell the person in one line.')
    expect(passed).toContain('A wake is not permission to merge')
    expect(passed).not.toContain('Fix what this branch broke')
    expect(passed).not.toContain('Answer each review comment')
    expect(passed).not.toContain('quoted from the host')

    request.state = 'merged'
    await harness.poll()
    const merged = harness.wake()?.text ?? ''
    expect(merged).toContain('- Nothing is left to do on this request.')
    expect(merged).not.toContain('A wake is not permission to merge')
  })
})
