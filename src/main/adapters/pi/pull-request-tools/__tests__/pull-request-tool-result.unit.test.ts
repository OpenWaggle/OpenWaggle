import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestToolCall } from '../pull-request-tool-context'
import { PULL_REQUEST_RESULT_LIMIT_BYTES, toolOutput } from '../pull-request-tool-result'

describe('toolOutput', () => {
  it('saves a result over 32 KB whole and gives the model a preview that fits', async () => {
    const saveFullResult = vi.fn(async () => '/scratch/pull-request-results/call-1.json')
    const call = fromPartial<PullRequestToolCall>({
      toolCallId: 'call-1',
      scratchDirectory: '/scratch',
      backend: { saveFullResult },
    })

    const output = await toolOutput(call, {
      ok: true,
      value: { rows: Array.from({ length: 2_000 }, (_, index) => `"row" ${String(index)}\n`) },
    })

    expect(new TextEncoder().encode(output.text).byteLength).toBeLessThanOrEqual(
      PULL_REQUEST_RESULT_LIMIT_BYTES,
    )
    expect(JSON.parse(output.text)).toMatchObject({
      truncated: { fullResult: '/scratch/pull-request-results/call-1.json' },
    })
    expect(saveFullResult).toHaveBeenCalledWith(expect.any(String), '/scratch', 'call-1')
  })

  it('keeps the request and its provider in a cut result, for the window to label the call', async () => {
    const call = fromPartial<PullRequestToolCall>({
      toolCallId: 'call-1',
      scratchDirectory: '/scratch',
      backend: { saveFullResult: async () => '/scratch/pull-request-results/call-1.json' },
    })

    const output = await toolOutput(call, {
      ok: true,
      value: {
        request: 'acme/app!7',
        provider: 'gitlab',
        rows: Array.from({ length: 2_000 }, (_, index) => `"row" ${String(index)}\n`),
      },
    })

    expect(output.details).toMatchObject({
      request: 'acme/app!7',
      provider: 'gitlab',
      truncated: { fullResult: '/scratch/pull-request-results/call-1.json' },
    })
    expect(JSON.parse(output.text)).toMatchObject({ request: 'acme/app!7', provider: 'gitlab' })
  })

  it('passes a failure message through unchanged', async () => {
    const output = await toolOutput(fromPartial<PullRequestToolCall>({}), {
      ok: false,
      code: 'rate-limited',
      message: 'GitHub rate-limited this account. Try again after 12:00.',
    })

    expect(output).toMatchObject({
      isError: true,
      text: 'GitHub rate-limited this account. Try again after 12:00.',
    })
  })
})
