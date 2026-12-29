import { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationOutcomeReport,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import { USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION } from '@shared/usage-statistics/contract'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { handleMock, reportErrorMock, recordMock, enabledMock } = vi.hoisted(() => ({
  handleMock: vi.fn(),
  reportErrorMock: vi.fn(),
  recordMock: vi.fn(),
  enabledMock: vi.fn(() => true),
}))

vi.mock('electron', () => ({ protocol: { handle: handleMock } }))
vi.mock('../error-reporting', () => ({ reportError: reportErrorMock }))
vi.mock('../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('../usage-statistics/usage-statistics-recorder', () => ({
  recordUsageStatistics: recordMock,
}))
vi.mock('../usage-statistics/usage-statistics-enablement', () => ({
  isUsageStatisticsEnabled: enabledMock,
}))

import {
  forgetRememberedInlineVisualizationSourcesForTests,
  recordInlineVisualizationOutcome,
} from '../inline-visualization-outcome'
import {
  inlineVisualizationUrl,
  registerInlineVisualizationFrame,
  registerInlineVisualizationProtocolOnce,
} from '../inline-visualization-protocol'

const SESSION_ID = 'session-measured'
const SOURCE_PATH = '/Users/someone/project/.openwaggle/visualizations/revenue.html'

function report(overrides: Partial<InlineVisualizationOutcomeReport> = {}) {
  return {
    sessionId: SESSION_ID,
    sourcePath: SOURCE_PATH,
    ready: true,
    errors: [],
    ...overrides,
  } satisfies InlineVisualizationOutcomeReport
}

let frameSequence = 0
let readSource: () => Promise<InlineVisualizationReadResult> = async () => ({
  status: 'unavailable',
  reason: 'missing',
})

let handler: ((request: { readonly url: string }) => Promise<Response>) | undefined

/** The protocol registers once per process: one handler reads whatever `readSource` is now. */
function protocolHandler() {
  if (handler !== undefined) return handler
  registerInlineVisualizationProtocolOnce({ readSource: () => readSource() })
  const registered = handleMock.mock.calls[0]?.[1]
  if (typeof registered !== 'function') throw new Error('Expected the visualization handler.')
  const ready = (request: { readonly url: string }) => registered(request)
  handler = ready
  return ready
}

async function serve(sessionId: string, sourcePath: string) {
  frameSequence += 1
  const frameId = `42345678-1234-4123-8123-${String(frameSequence).padStart(12, '0')}`
  registerInlineVisualizationFrame(
    { frameId, reducedMotion: false, sessionId: SessionId(sessionId), sourcePath },
    5,
  )
  return protocolHandler()({ url: inlineVisualizationUrl(frameId) })
}

describe('Inline visualization measurement in the window main process (ADR 0111)', () => {
  beforeEach(() => {
    recordMock.mockReset()
    reportErrorMock.mockReset()
    enabledMock.mockReturnValue(true)
    forgetRememberedInlineVisualizationSourcesForTests()
  })

  it('records one observation with the summary of the source the protocol served', async () => {
    readSource = async () => ({
      status: 'loaded',
      contents:
        '<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script><p>Q3 revenue for ACME</p>',
      sizeBytes: 100,
    })
    await serve(SESSION_ID, SOURCE_PATH)

    recordInlineVisualizationOutcome(
      report({
        model: 'anthropic/claude-opus-4-7',
        errors: [
          {
            kind: 'script-error',
            phase: 'interaction',
            errorType: 'TypeError',
            message: "Cannot read properties of null (reading 'ACME-SECRET')",
          },
        ],
      }),
    )

    expect(recordMock).toHaveBeenCalledTimes(1)
    const [observation] = recordMock.mock.calls[0] ?? []
    expect(observation).toEqual({
      kind: 'visualization-shown',
      properties: {
        outcome: 'errors',
        failure_kinds: ['script-error'],
        phases: ['interaction'],
        error_types: ['TypeError'],
        error_categories: ['null-property-read'],
        libraries: ['d3'],
        cdn_hosts: ['cdn.jsdelivr.net'],
        packages: ['d3'],
        provider: 'anthropic',
        model: 'claude-opus-4-7',
        skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
      },
    })
    const serialized = JSON.stringify(observation)
    for (const leaked of ['ACME', 'revenue', 'Users', SESSION_ID]) {
      expect(serialized).not.toContain(leaked)
    }
  })

  it('summarizes nothing and records nothing while statistics are off', async () => {
    readSource = async () => ({
      status: 'loaded',
      contents: '<script src="https://unpkg.com/d3@7.9.0/x.js"></script>',
      sizeBytes: 10,
    })
    enabledMock.mockReturnValue(false)
    await serve('session-off', '/off.html')
    enabledMock.mockReturnValue(true)

    recordInlineVisualizationOutcome(report({ sessionId: 'session-off', sourcePath: '/off.html' }))

    // Served while off, so no summary was kept: the outcome has no library, host or package.
    expect(recordMock.mock.calls[0]?.[0]).toEqual({
      kind: 'visualization-shown',
      properties: {
        outcome: 'ok',
        skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
      },
    })
    recordMock.mockReset()
    enabledMock.mockReturnValue(false)
    recordInlineVisualizationOutcome(report())
    expect(recordMock).not.toHaveBeenCalled()
  })

  it('records an outcome with no source summary when the source was unavailable', async () => {
    readSource = async () => ({ status: 'unavailable', reason: 'missing' })
    await serve('session-missing', '/missing.html')

    recordInlineVisualizationOutcome(
      report({
        sessionId: 'session-missing',
        sourcePath: '/missing.html',
        ready: false,
        unavailableReason: 'missing',
      }),
    )

    expect(recordMock.mock.calls[0]?.[0]).toEqual({
      kind: 'visualization-shown',
      properties: {
        outcome: 'unavailable',
        unavailable_reason: 'missing',
        skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
      },
    })
  })

  it('drops a previously cached source summary when a later load is unavailable', async () => {
    readSource = async () => ({
      status: 'loaded',
      contents: '<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>',
      sizeBytes: 80,
    })
    await serve('session-deleted', '/deleted.html')

    recordInlineVisualizationOutcome(
      report({
        sessionId: 'session-deleted',
        sourcePath: '/deleted.html',
        ready: false,
        unavailableReason: 'missing',
      }),
    )

    expect(recordMock.mock.calls[0]?.[0]).toEqual({
      kind: 'visualization-shown',
      properties: {
        outcome: 'unavailable',
        unavailable_reason: 'missing',
        skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
      },
    })
  })

  it('records nothing for a visualization that was never shown', () => {
    recordInlineVisualizationOutcome(report({ ready: false }))

    expect(recordMock).not.toHaveBeenCalled()
  })

  it('reports a failure of its own code to Sentry with a fixed message, never the report', () => {
    recordMock.mockImplementation(() => {
      throw new Error('ACME-SECRET /Users/someone/project')
    })

    expect(() => recordInlineVisualizationOutcome(report())).not.toThrow()

    expect(reportErrorMock).toHaveBeenCalledTimes(1)
    const [error, origin] = reportErrorMock.mock.calls[0] ?? []
    expect(origin).toBe('application')
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ message: 'Inline visualization measurement failed' })
    expect(error).not.toHaveProperty('cause')
    recordMock.mockReset()
  })
})

describe('a failed source summary', () => {
  beforeEach(() => {
    recordMock.mockReset()
    reportErrorMock.mockReset()
    enabledMock.mockReturnValue(true)
    forgetRememberedInlineVisualizationSourcesForTests()
  })

  it('still serves the visualization and reports a fixed message to Sentry', async () => {
    readSource = async () => ({
      status: 'loaded',
      contents: '<p id="marker">Q3 revenue for ACME</p>',
      sizeBytes: 40,
    })
    enabledMock.mockImplementation(() => {
      throw new Error('ACME-SECRET /Users/someone/project')
    })

    const response = await serve('session-summary-fails', '/Users/someone/secret.html')

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('id="marker"')
    expect(reportErrorMock).toHaveBeenCalledTimes(1)
    const [error, origin] = reportErrorMock.mock.calls[0] ?? []
    expect(origin).toBe('application')
    expect(error).toMatchObject({ message: 'Inline visualization source summary failed' })
    expect(error).not.toHaveProperty('cause')
    expect(JSON.stringify([error, origin])).not.toContain('ACME-SECRET')
    enabledMock.mockReturnValue(true)
  })
})

describe('the protocol handler reports its own failures to Sentry', () => {
  beforeEach(() => {
    reportErrorMock.mockReset()
  })

  it('sends a fixed message for a failed request, never the error, URL or path', async () => {
    readSource = async () => {
      throw new Error('ACME-SECRET /Users/someone/secret.html failed')
    }

    const response = await serve('session-failing', '/Users/someone/secret.html')

    expect(response.status).toBe(404)
    expect(reportErrorMock).toHaveBeenCalledTimes(1)
    const [error, origin] = reportErrorMock.mock.calls[0] ?? []
    expect(origin).toBe('application')
    expect(error).toMatchObject({ message: 'Inline visualization request failed' })
    expect(JSON.stringify([error, origin])).not.toContain('ACME-SECRET')
  })

  it('sends nothing for a page that merely asks for something that is not served', async () => {
    const response = await protocolHandler()({
      url: 'openwaggle-visualization://frame-00000000-0000-4000-8000-000000000000/',
    })

    expect(response.status).toBe(404)
    expect(reportErrorMock).not.toHaveBeenCalled()
  })
})
