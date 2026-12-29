import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock, chatState } = vi.hoisted(() => {
  const chatState: { activeSession: unknown } = { activeSession: null }
  return { apiMock: { unregisterInlineVisualizationFrame: vi.fn() }, chatState }
})

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))
vi.mock('../chat-store', () => ({ useChatStore: { getState: () => chatState } }))

import { reportInlineVisualizationDiagnostics } from '../inline-visualization-diagnostics'
import { startInlineVisualizationOutcomeReporting } from '../inline-visualization-outcome-reporter'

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
    stop = startInlineVisualizationOutcomeReporting()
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
