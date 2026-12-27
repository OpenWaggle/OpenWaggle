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

  it('passes a short failure message with no credential through unchanged', async () => {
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

  it("removes credentials from a host's failure text and cuts a long one", async () => {
    const token = `glpat-${'q7Hk'.repeat(6)}`
    const message = `glab api could not reach GitLab at gitlab.com: ${token} https://mona:hunter2@gitlab.com/x ${'more '.repeat(1_000)}`

    const output = await toolOutput(fromPartial<PullRequestToolCall>({}), {
      ok: false,
      code: 'unknown',
      message,
    })

    expect(output.isError).toBe(true)
    expect(output.text).not.toContain(token)
    expect(output.text).not.toContain('hunter2')
    expect(output.text).toMatch(/\[\d+ more characters cut\]$/u)
    expect(output.text.length).toBeLessThan(2_100)
    expect(output.details).toMatchObject({ ok: false, code: 'unknown', message: output.text })
  })

  it('removes TanStack Source tokens, new and from before the rename', async () => {
    const tokens = ['tsp_', 'gfp_', 'gfa_', 'gfj_'].map((prefix) => `${prefix}${'b1'.repeat(16)}`)

    const output = await toolOutput(fromPartial<PullRequestToolCall>({}), {
      ok: false,
      code: 'rejected',
      message: `Source answered: ${tokens.join(' ')}`,
    })

    for (const token of tokens) expect(output.text).not.toContain(token)
  })
})
