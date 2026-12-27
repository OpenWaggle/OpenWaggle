import { SupportedModelId } from '@shared/types/brand'
import type { JsonValue } from '@shared/types/json'
import { describe, expect, it } from 'vitest'
import { RunCliOutput } from '../run-cli-output'
import { RunCliPresenter, summarizeToolArguments } from '../run-cli-presenter'

function presenter() {
  const stdout: string[] = []
  const stderr: string[] = []
  const instance = new RunCliPresenter({
    reply: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
  })
  return { instance, stdout, stderr }
}

describe('run CLI presenter', () => {
  it('summarizes common tool arguments on one line', () => {
    expect(summarizeToolArguments({ command: 'pnpm\n  test' })).toBe('pnpm test')
    expect(summarizeToolArguments({ path: 'src/index.ts', content: 'x' })).toBe('src/index.ts')
    expect(summarizeToolArguments({ other: 1 })).toBe('{"other":1}')
    expect(summarizeToolArguments(null)).toBe('')
    expect(summarizeToolArguments({ command: 'x'.repeat(200) })).toHaveLength(120)
  })

  it('ends a partial reply line before writing progress', () => {
    const { instance, stdout, stderr } = presenter()
    const update = (delta: string) =>
      instance.present({
        kind: 'session-transport',
        sessionId: 's',
        event: {
          type: 'message_update',
          timestamp: 1,
          messageId: 'm',
          role: 'assistant',
          assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
        },
      })

    update('Looking')
    instance.present({
      kind: 'session-transport',
      sessionId: 's',
      event: {
        type: 'tool_execution_end',
        timestamp: 1,
        toolCallId: 't',
        toolName: 'read',
        result: null,
        isError: true,
      },
    })
    update('Done\n')
    instance.endReplyLine()

    expect(stdout.join('')).toBe('Looking\nDone\n')
    expect(stderr.join('')).toBe('  read failed\n')
  })

  it("shows a browser tool's notice while it waits, once, and no other tool's output", () => {
    const { instance, stderr } = presenter()
    const notice =
      'The Session Host is downloading Chrome Headless Shell 159.0.8154.6 for its headless browser, which it does once. Browser actions start when it finishes.'
    const update = (toolCallId: string, toolName: string, partialResult: JsonValue) =>
      instance.present({
        kind: 'session-transport',
        sessionId: 's',
        event: {
          type: 'tool_execution_update',
          timestamp: 1,
          toolCallId,
          toolName,
          args: {},
          partialResult,
        },
      })
    const browserNotice = {
      content: [{ type: 'text', text: notice }],
      details: { kind: 'browser-preview', operation: 'open', result: null },
    }

    update('t-1', 'preview_open', browserNotice)
    update('t-1', 'preview_open', browserNotice)
    update('t-2', 'bash', { content: [{ type: 'text', text: 'partial output' }], details: {} })

    expect(stderr.join('')).toBe(`  ${notice}\n`)
  })

  it('reports worktree setup and terminal agent errors', () => {
    const { instance, stderr } = presenter()
    instance.present({
      kind: 'session-worktree-launch',
      sessionId: 's',
      model: SupportedModelId('openai/gpt-5'),
      mode: 'classic',
      event: { type: 'failure', errorMessage: 'branch exists' },
    })
    instance.present({
      kind: 'session-transport',
      sessionId: 's',
      event: {
        type: 'agent_end',
        timestamp: 1,
        runId: 'r',
        reason: 'error',
        error: { message: 'rate limited' },
      },
    })

    instance.present({
      kind: 'session-transport',
      sessionId: 's',
      event: {
        type: 'agent_end',
        timestamp: 2,
        runId: 'r',
        reason: 'aborted',
        error: { message: 'Request aborted' },
      },
    })

    expect(stderr.join('')).toBe(
      'openwaggle: worktree setup failed: branch exists\nopenwaggle: error: rate limited\n',
    )
  })

  // #511: attempt 0 waits out another Run's provider rate limit, a later attempt is the Run's own
  // retry; #735: a wait of a minute or more reads in minutes.
  it.each([
    [0, 22_100, 'openwaggle: rate limited by Anthropic, continuing in 23 s'],
    [0, 460_000, 'openwaggle: rate limited by Anthropic, continuing in 7 min 40 s'],
    [0, 15 * 60_000, 'openwaggle: rate limited by Anthropic, continuing in 15 min'],
    [1, 460_000, 'openwaggle: rate limited by Anthropic, retrying in 7 min 40 s (attempt 1/3)'],
  ])(
    'reports attempt %i of a provider rate-limit wait of %i ms with its length',
    (attempt, delayMs, line) => {
      const { instance, stderr } = presenter()
      instance.present({
        kind: 'session-transport',
        sessionId: 's',
        event: {
          type: 'auto_retry_start',
          timestamp: 1,
          attempt,
          maxAttempts: 3,
          delayMs,
          errorMessage: '429 rate_limit_error',
          rateLimitedBy: 'Anthropic',
        },
      })

      expect(stderr.join('')).toBe(`${line}\n`)
    },
  )
})

describe('run CLI presenter on a terminal', () => {
  it('writes a held emoji before a progress note that interrupts the reply line', async () => {
    const combined: string[] = []
    const output = new RunCliOutput(
      {
        writeStdout: async (text) => {
          combined.push(`out:${text}`)
        },
        writeStderr: (text) => combined.push(`err:${text}`),
        stdoutIsTerminal: true,
      },
      () => undefined,
    )
    const instance = new RunCliPresenter({
      reply: (text) => output.reply(text),
      stderr: (text) => output.stderr(text),
    })
    const update = (delta: string) =>
      instance.present({
        kind: 'session-transport',
        sessionId: 's',
        event: {
          type: 'message_update',
          timestamp: 1,
          messageId: 'm',
          role: 'assistant',
          assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
        },
      })

    update('Done \u2764')
    update('\ufe0f')
    instance.status('retrying')
    await output.flushed()

    expect(combined.join('')).toBe('out:Done out:\u2764\ufe0f\nerr:openwaggle: retrying\n')
  })
})
