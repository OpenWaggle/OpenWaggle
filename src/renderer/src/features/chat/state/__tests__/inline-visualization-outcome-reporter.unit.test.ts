import { decodeInlineVisualizationUnregisterInput } from '@shared/schemas/inline-visualization'
import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({ unregisterInlineVisualizationFrame: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { reportInlineVisualizationDiagnostics } from '../inline-visualization-diagnostics'
import {
  type ActiveSessionForVisualizationReporting,
  startInlineVisualizationOutcomeReporting,
} from '../inline-visualization-outcome-reporter'

const chatState: { activeSession: ActiveSessionForVisualizationReporting | null } = {
  activeSession: null,
}

const SESSION_ID = SessionId('session-1')
const SOURCE_PATH = '/Users/someone/project/.openwaggle/visualizations/chart.html'

function mount(instanceId = 'instance-1') {
  reportInlineVisualizationDiagnostics({
    kind: 'mounted',
    instanceId,
    sessionId: SESSION_ID,
    sourcePath: SOURCE_PATH,
  })
}

function failure(overrides: Partial<InlineVisualizationFrameError> = {}) {
  return {
    kind: 'script-error',
    phase: 'load',
    errorType: 'TypeError',
    message: 'x is not a function',
    ...overrides,
  } satisfies InlineVisualizationFrameError
}

function sentReports() {
  return apiMock.unregisterInlineVisualizationFrame.mock.calls.map(([input]) => input)
}

describe('inline visualization outcome reporting (ADR 0111)', () => {
  let stop: () => void

  beforeEach(() => {
    apiMock.unregisterInlineVisualizationFrame.mockReset()
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
    chatState.activeSession = null
    stop = startInlineVisualizationOutcomeReporting(() => chatState.activeSession)
  })

  afterEach(() => {
    stop()
  })

  it('reports a frame that rendered once, when it unmounts', () => {
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })
    expect(sentReports()).toEqual([])

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()).toEqual([
      { outcome: { sessionId: SESSION_ID, sourcePath: SOURCE_PATH, ready: true, errors: [] } },
    ])
  })

  it('reports a frame that unmounted before it rendered, which main does not count as shown', () => {
    mount()

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()).toEqual([
      { outcome: { sessionId: SESSION_ID, sourcePath: SOURCE_PATH, ready: false, errors: [] } },
    ])
  })

  it('collects its errors in order and reports an ended frame at once, only once', () => {
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })
    reportInlineVisualizationDiagnostics({
      kind: 'error',
      instanceId: 'instance-1',
      error: failure({ message: 'first' }),
    })
    reportInlineVisualizationDiagnostics({
      kind: 'ended',
      instanceId: 'instance-1',
      reason: 'unresponsive',
    })
    reportInlineVisualizationDiagnostics({
      kind: 'error',
      instanceId: 'instance-1',
      error: failure({ message: 'late' }),
    })
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()).toEqual([
      {
        outcome: {
          sessionId: SESSION_ID,
          sourcePath: SOURCE_PATH,
          ready: true,
          errors: [failure({ message: 'first' })],
          endReason: 'unresponsive',
        },
      },
    ])
  })

  it('reports an unavailable source at once', () => {
    mount()

    reportInlineVisualizationDiagnostics({
      kind: 'source-unavailable',
      instanceId: 'instance-1',
      reason: 'missing',
    })

    expect(sentReports()).toEqual([
      {
        outcome: {
          sessionId: SESSION_ID,
          sourcePath: SOURCE_PATH,
          ready: false,
          errors: [],
          unavailableReason: 'missing',
        },
      },
    ])
  })

  it('keeps the first 32 errors of a frame that keeps failing', () => {
    mount()
    for (let index = 0; index < 50; index += 1) {
      reportInlineVisualizationDiagnostics({
        kind: 'error',
        instanceId: 'instance-1',
        error: failure({ message: `error ${String(index)}` }),
      })
    }

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    const [report] = sentReports()
    expect(report?.outcome.errors).toHaveLength(32)
    expect(report?.outcome.errors[0]?.message).toBe('error 0')
  })

  it('tracks frames apart and ignores events of one it never saw mount', () => {
    mount('a')
    mount('b')
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'a' })
    reportInlineVisualizationDiagnostics({ kind: 'error', instanceId: 'b', error: failure() })
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'stranger' })
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'a' })
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'b' })

    const reports = sentReports().map((input) => input.outcome)
    expect(reports.map((outcome) => [outcome.ready, outcome.errors.length])).toEqual([
      [true, 0],
      [false, 1],
    ])
  })

  it('names the model of the newest reply in the open Session that shows the source', () => {
    chatState.activeSession = {
      id: SESSION_ID,
      messages: [
        { role: 'assistant', model: 'anthropic/old', parts: [{ type: 'text', text: 'hello' }] },
        {
          role: 'assistant',
          model: 'anthropic/claude-opus-4-7',
          parts: [{ type: 'text', text: `visualize${JSON.stringify({ path: SOURCE_PATH })}` }],
        },
        { role: 'user', model: 'user/model', parts: [{ type: 'text', text: SOURCE_PATH }] },
      ],
    }
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()[0]?.outcome).toMatchObject({ model: 'anthropic/claude-opus-4-7' })
  })

  it('names no model when another Session is open', () => {
    chatState.activeSession = { id: 'another', messages: [] }
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()[0]?.outcome).not.toHaveProperty('model')
  })

  it('keeps the reply model when switching away from the Session before unmount', () => {
    chatState.activeSession = {
      id: SESSION_ID,
      messages: [
        {
          role: 'assistant',
          model: 'anthropic/claude-opus-4-7',
          parts: [{ type: 'text', text: `visualize${JSON.stringify({ path: SOURCE_PATH })}` }],
        },
      ],
    }
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })
    // Session switches update activeSession before React unmounts the previous Session's tree.
    chatState.activeSession = { id: 'another', messages: [] }

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()[0]?.outcome).toMatchObject({ model: 'anthropic/claude-opus-4-7' })
  })

  describe('what main decodes', () => {
    function decodedReports() {
      return sentReports().map((input) => decodeInlineVisualizationUnregisterInput(input))
    }

    it.each([
      [
        'a message and a URL over the limit',
        failure({ message: 'm'.repeat(10_000), url: `https://x.test/${'u'.repeat(10_000)}` }),
      ],
      ['an error type over the limit', failure({ errorType: 'E'.repeat(1_000) })],
      ['a line and a column', failure({ line: 12, column: 3 })],
      ['a kind that has a URL', failure({ kind: 'request-refused', url: 'http://127.0.0.1:9/' })],
    ])('accepts a report with %s', (_label, error) => {
      chatState.activeSession = {
        id: SESSION_ID,
        messages: [
          {
            role: 'assistant',
            model: `provider/${'m'.repeat(500)}`,
            parts: [{ type: 'text', text: `visualize${JSON.stringify({ path: SOURCE_PATH })}` }],
          },
        ],
      }
      mount()
      reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId: 'instance-1' })
      reportInlineVisualizationDiagnostics({ kind: 'error', instanceId: 'instance-1', error })

      reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

      expect(decodedReports()).toEqual([{ success: true, data: sentReports()[0] }])
    })

    it('accepts every shape one frame sends, whatever ended it', () => {
      const endings = [
        { kind: 'ended', instanceId: 'a', reason: 'navigated' },
        { kind: 'ended', instanceId: 'b', reason: 'protocol-lost' },
        { kind: 'ended', instanceId: 'c', reason: 'unresponsive' },
        { kind: 'source-unavailable', instanceId: 'd', reason: 'session-missing' },
        { kind: 'unmounted', instanceId: 'e' },
      ] as const
      for (const event of endings) {
        mount(event.instanceId)
        reportInlineVisualizationDiagnostics(event)
      }

      const decoded = decodedReports()

      expect(decoded).toHaveLength(endings.length)
      expect(decoded.every((result) => result.success)).toBe(true)
    })

    it('keeps the start of a text it cut', () => {
      mount()
      reportInlineVisualizationDiagnostics({
        kind: 'error',
        instanceId: 'instance-1',
        error: failure({ message: `start-${'m'.repeat(10_000)}` }),
      })

      reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

      const message = sentReports()[0]?.outcome.errors[0]?.message ?? ''
      expect(message).toHaveLength(4096)
      expect(message.startsWith('start-')).toBe(true)
    })

    it('accepts a report whose sessionId or sourcePath exceeds main limits', () => {
      reportInlineVisualizationDiagnostics({
        kind: 'mounted',
        instanceId: 'oversized-id',
        sessionId: SessionId('s'.repeat(1_000)),
        sourcePath: `/${'p'.repeat(40_000)}.html`,
      })
      reportInlineVisualizationDiagnostics({
        kind: 'source-unavailable',
        instanceId: 'oversized-id',
        reason: 'read-failed',
      })

      expect(decodedReports()).toEqual([{ success: true, data: sentReports()[0] }])
    })
  })

  it('survives a rejected report and reports nothing after it stops', async () => {
    apiMock.unregisterInlineVisualizationFrame.mockRejectedValue(new Error('window closing'))
    mount()
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })
    await Promise.resolve()
    stop()
    apiMock.unregisterInlineVisualizationFrame.mockClear()
    mount()

    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(sentReports()).toEqual([])
  })
})
