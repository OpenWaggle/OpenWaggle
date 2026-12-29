import type {
  InlineVisualizationFrameError,
  InlineVisualizationOutcomeReport,
} from '@shared/types/inline-visualization'
import {
  USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
  USAGE_STATISTICS_VISUALIZATION_END_REASONS,
  USAGE_STATISTICS_VISUALIZATION_UNAVAILABLE_REASONS,
  USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS,
} from '@shared/usage-statistics/contract'
import {
  usageStatisticsEpochDay,
  validateUsageStatisticsEvent,
} from '@shared/usage-statistics/validation'
import { describe, expect, it } from 'vitest'
import {
  classifyVisualizationError,
  visualizationErrorType,
  visualizationShownProperties,
} from '../usage-statistics-visualization'
import { summarizeVisualizationSource } from '../usage-statistics-visualization-source'

const DAY = '2026-12-29'

function failure(overrides: Partial<InlineVisualizationFrameError> = {}) {
  return {
    kind: 'script-error',
    phase: 'load',
    errorType: 'TypeError',
    message: 'x',
    ...overrides,
  } satisfies InlineVisualizationFrameError
}

function report(overrides: Partial<InlineVisualizationOutcomeReport> = {}) {
  return {
    sessionId: 'session-1',
    sourcePath: '/Users/someone/project/chart.html',
    ready: true,
    errors: [],
    ...overrides,
  } satisfies InlineVisualizationOutcomeReport
}

function accepted(properties: unknown) {
  return validateUsageStatisticsEvent(
    { name: 'visualization.shown', day: DAY, properties },
    usageStatisticsEpochDay(DAY) ?? 0,
  )
}

describe('classifyVisualizationError', () => {
  it.each([
    [
      'a name that was not defined',
      failure({ errorType: 'ReferenceError', message: 'd3 is not defined' }),
      'undefined-global',
    ],
    [
      'a property read on null',
      failure({ message: "Cannot read properties of null (reading 'getContext')" }),
      'null-property-read',
    ],
    [
      'a property read on undefined',
      failure({ message: "Cannot read properties of undefined (reading 'map')" }),
      'null-property-read',
    ],
    [
      'a value that is not a function',
      failure({ message: 'd3.scaleOrdinal is not a function' }),
      'not-a-function',
    ],
    [
      'the ResizeObserver warning, which the frame runtime drops and which has no category',
      failure({
        errorType: 'unknown',
        message: 'ResizeObserver loop completed with undelivered notifications.',
      }),
      'other',
    ],
    [
      'a refused request',
      failure({ kind: 'request-refused', message: 'refused', url: 'http://192.168.1.2/' }),
      'refused-request',
    ],
    [
      'a module that failed to import',
      failure({
        kind: 'unhandled-rejection',
        errorType: 'TypeError',
        message: 'Failed to fetch dynamically imported module: https://x.test/a.js',
      }),
      'failed-import',
    ],
    [
      'a script that failed to load',
      failure({ kind: 'load-failed', message: 'x', url: 'https://x.test/lib.js?v=1' }),
      'failed-import',
    ],
    [
      'an image that failed to load',
      failure({ kind: 'load-failed', message: 'x', url: 'https://x.test/a.png' }),
      'failed-resource',
    ],
    [
      'a Codex-only API',
      failure({ errorType: 'TypeError', message: 'window.codex.callTool is not a function' }),
      'codex-only-api',
    ],
    [
      'anything else',
      failure({ errorType: 'Error', message: 'Something went wrong in my chart' }),
      'other',
    ],
  ] as const)('puts %s in its category', (_label, error, category) => {
    expect(classifyVisualizationError(error)).toBe(category)
  })
})

describe('visualizationErrorType', () => {
  it('keeps built-in error constructors and turns any other name into other', () => {
    expect(visualizationErrorType('TypeError')).toBe('TypeError')
    expect(visualizationErrorType('DOMException')).toBe('DOMException')
    expect(visualizationErrorType('AcmeInternalCustomerError')).toBe('other')
    expect(visualizationErrorType('unknown')).toBe('other')
    expect(visualizationErrorType('')).toBe('other')
  })
})

describe('visualizationShownProperties', () => {
  it('is not an event for a visualization that never rendered and failed nothing', () => {
    expect(
      visualizationShownProperties({ report: report({ ready: false }), source: undefined }),
    ).toBeNull()
  })

  it('is ok for a frame that rendered with no error', () => {
    const properties = visualizationShownProperties({ report: report(), source: undefined })

    expect(properties).toEqual({
      outcome: 'ok',
      skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
    })
    expect(accepted(properties ?? {})).toMatchObject({ ok: true })
  })

  it('summarizes failures that did not end the frame', () => {
    const properties = visualizationShownProperties({
      report: report({
        errors: [
          failure({ errorType: 'ReferenceError', message: 'Chart is not defined' }),
          failure({
            phase: 'interaction',
            message: "Cannot read properties of null (reading 'x')",
          }),
          failure({ kind: 'unhandled-rejection', errorType: 'AcmeError', message: 'boom' }),
          failure({
            kind: 'load-failed',
            phase: 'load',
            errorType: 'unknown',
            message: 'x',
            url: 'https://x.test/i.png',
          }),
        ],
      }),
      source: undefined,
    })

    expect(properties).toMatchObject({
      outcome: 'errors',
      failure_kinds: ['load-failed', 'script-error', 'unhandled-rejection'],
      phases: ['interaction', 'load'],
      error_types: ['ReferenceError', 'TypeError', 'other'].sort(),
      error_categories: ['failed-resource', 'null-property-read', 'other', 'undefined-global'],
    })
    expect(accepted(properties ?? {})).toMatchObject({ ok: true })
  })

  it('lets an ended frame and an unavailable source win over errors and readiness', () => {
    const ended = visualizationShownProperties({
      report: report({ endReason: 'unresponsive', errors: [failure()] }),
      source: undefined,
    })
    const unavailable = visualizationShownProperties({
      report: report({ ready: false, unavailableReason: 'missing' }),
      source: undefined,
    })

    expect(ended).toMatchObject({ outcome: 'ended', end_reason: 'unresponsive' })
    expect(unavailable).toMatchObject({ outcome: 'unavailable', unavailable_reason: 'missing' })
    expect(unavailable).not.toHaveProperty('end_reason')
    expect(accepted(ended ?? {})).toMatchObject({ ok: true })
    expect(accepted(unavailable ?? {})).toMatchObject({ ok: true })
  })

  it('adds the source summary and the model as run.finished names them', () => {
    const source = summarizeVisualizationSource(
      '<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>',
    )
    const properties = visualizationShownProperties({
      report: report({ model: 'anthropic/claude-opus-4-7' }),
      source,
    })

    expect(properties).toMatchObject({
      libraries: ['d3'],
      cdn_hosts: ['cdn.jsdelivr.net'],
      packages: ['d3'],
      provider: 'anthropic',
      model: 'claude-opus-4-7',
    })
    expect(accepted(properties ?? {})).toMatchObject({ ok: true })
  })

  it('keeps a model with a slash and replaces one that is not a catalog-shaped identifier', () => {
    const routed = visualizationShownProperties({
      report: report({ model: 'openrouter/anthropic/claude-opus-4-7' }),
      source: undefined,
    })
    const odd = visualizationShownProperties({
      report: report({ model: 'my provider/My Private Model!' }),
      source: undefined,
    })
    const unknown = visualizationShownProperties({
      report: report({ model: 'not-a-model-ref' }),
      source: undefined,
    })

    expect(routed).toMatchObject({ provider: 'openrouter', model: 'anthropic/claude-opus-4-7' })
    expect(odd).toMatchObject({ provider: 'custom', model: 'custom' })
    expect(unknown).not.toHaveProperty('model')
    expect(unknown).not.toHaveProperty('provider')
  })

  it('never carries a message, URL, path, Session id, line or stack frame', () => {
    const secret = 'SECRET-ACME-TOKEN'
    const properties = visualizationShownProperties({
      report: report({
        sessionId: `session-${secret}`,
        sourcePath: `/Users/${secret}/charts/quarterly-revenue.html`,
        errors: [
          failure({
            errorType: `${secret}Error`,
            message: `Cannot read properties of null: ${secret} at /Users/${secret}/a.js:1:2`,
            line: 12,
            column: 34,
            url: `https://internal.${secret}.test/api?key=${secret}`,
          }),
          failure({ kind: 'request-refused', message: secret, url: `http://10.0.0.1/${secret}` }),
          failure({ kind: 'load-failed', message: secret, url: `https://x.test/${secret}.js` }),
        ],
      }),
      source: summarizeVisualizationSource(
        `<script src="https://${secret}.example/lib.js"></script><p>${secret}</p>`,
      ),
    })
    const serialized = JSON.stringify(properties)

    expect(serialized).not.toContain(secret)
    expect(serialized).not.toContain('/Users')
    expect(serialized).not.toContain('quarterly')
    expect(serialized).not.toContain('session-')
    expect(serialized).not.toMatch(/https?:/u)
    expect(accepted(properties ?? {})).toMatchObject({ ok: true })
    for (const key of Object.keys(properties ?? {})) {
      expect(['message', 'url', 'path', 'session_id', 'line', 'stack']).not.toContain(key)
    }
  })

  it('emits only the reason matching the outcome when both endReason and unavailableReason are set', () => {
    const properties = visualizationShownProperties({
      report: report({ endReason: 'unresponsive', unavailableReason: 'missing' }),
      source: undefined,
    })

    expect(properties).toMatchObject({ outcome: 'unavailable', unavailable_reason: 'missing' })
    expect(properties).not.toHaveProperty('end_reason')
    expect(accepted(properties ?? {})).toMatchObject({ ok: true })
  })
})

describe('the visualization lists agree with the frame contract', () => {
  it('lists every end reason and unavailable reason the window can report', () => {
    const endReasons: readonly string[] = USAGE_STATISTICS_VISUALIZATION_END_REASONS
    const unavailableReasons: readonly string[] = USAGE_STATISTICS_VISUALIZATION_UNAVAILABLE_REASONS
    const reportEndReasons = [
      'navigated',
      'protocol-lost',
      'unresponsive',
    ] as const satisfies readonly NonNullable<InlineVisualizationOutcomeReport['endReason']>[]
    const reportUnavailableReasons = [
      'invalid-path',
      'missing',
      'too-large',
      'read-failed',
      'session-missing',
    ] as const satisfies readonly NonNullable<
      InlineVisualizationOutcomeReport['unavailableReason']
    >[]

    expect([...endReasons].sort()).toEqual([...reportEndReasons].sort())
    expect([...unavailableReasons].sort()).toEqual([...reportUnavailableReasons].sort())
  })

  it('names the current skill version as the last published one', () => {
    expect(USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS.at(-1)).toBe(
      USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
    )
  })
})
