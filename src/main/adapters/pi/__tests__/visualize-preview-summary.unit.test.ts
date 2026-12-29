import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import { describe, expect, it } from 'vitest'
import { screenshotRenders, visualizePreviewSummary } from '../visualize-preview-summary'

const SHA = 'a'.repeat(64)
const REFERENCE = 'visualize{"path":"/work/chart.html"}'

function result(overrides: Partial<VisualizationCheckResult> = {}) {
  const base: VisualizationCheckResult = {
    status: 'clean',
    sourceSha256: SHA,
    findings: [],
    errors: [],
    renders: [
      { width: 360, appearance: 'light', contentHeight: 420, screenshotBase64: 'x' },
      { width: 736, appearance: 'light', contentHeight: 380, screenshotBase64: 'x' },
    ],
    browser: { state: 'ready' },
    referenceLine: REFERENCE,
    ...overrides,
  }
  return base
}

describe('the summary of a Visualization check the agent reads', () => {
  it('says clean, lists the heights and the browser, and gives the reference line to copy', () => {
    const text = visualizePreviewSummary(result(), [{ width: 736, appearance: 'light' }])

    expect(text).toContain('CLEAN')
    expect(text).toContain('Browser: ready')
    expect(text).toContain('- 360 light: 420 px')
    expect(text).toContain('- 736 light: 380 px')
    expect(text).toContain('Screenshots attached: 736 light.')
    expect(text.endsWith(REFERENCE)).toBe(true)
    expect(text).toContain('Source sha256: aaaaaaaaaaaa…')
  })

  it('lists findings with their fix and line, errors and the end of the frame, with no reference line', () => {
    const { referenceLine: _referenceLine, ...withoutReference } = result()
    const text = visualizePreviewSummary(
      {
        ...withoutReference,
        status: 'failed',
        wouldEnd: 'unresponsive',
        findings: [
          {
            severity: 'failure',
            code: 'viewport-height-unit',
            line: 4,
            message: 'Use a fixed px height.',
          },
          { severity: 'warning', code: 'root-without-id', message: 'Give it an id.' },
        ],
        errors: [
          {
            kind: 'script-error',
            phase: 'load',
            errorType: 'TypeError',
            message: 'x is not a function',
            line: 9,
          },
        ],
      },
      [],
    )

    expect(text).toContain('FAILED')
    expect(text).toContain('- failure viewport-height-unit (line 4): Use a fixed px height.')
    expect(text).toContain('- warning root-without-id: Give it an id.')
    expect(text).toContain('- script-error (line 9): x is not a function')
    expect(text).toContain('would END')
    expect(text).not.toContain('visualize{')
    expect(text).not.toContain('Screenshots attached')
  })

  it.each([
    [{ state: 'installing', progress: '40% of 90 MiB' }, 'downloading (40% of 90 MiB)'],
    [{ state: 'unavailable', reason: 'no space left' }, 'unavailable: no space left'],
  ] as const)('says only the static rules ran when the browser is %j', (browser, expected) => {
    const text = visualizePreviewSummary(
      result({ status: 'static-only', renders: [], browser }),
      [],
    )

    expect(text).toContain('STATIC-ONLY')
    expect(text).toContain(expected)
    expect(text).toContain('nothing was rendered')
  })

  it('bounds a long list of errors', () => {
    const errors = Array.from({ length: 20 }, (_, index) => ({
      kind: 'script-error' as const,
      phase: 'load' as const,
      errorType: 'Error',
      message: `error ${String(index)}`,
    }))

    const text = visualizePreviewSummary(result({ status: 'failed', errors }), [])

    expect(text).toContain('error 11')
    expect(text).not.toContain('error 12')
    expect(text).toContain('and 8 more')
  })
})

describe('which screenshots go to the agent', () => {
  const shot = (width: number, appearance: 'light' | 'dark') => ({
    width,
    appearance,
    contentHeight: 100,
    screenshotBase64: 'x',
  })

  it('takes 736 light, 736 dark and 360 light, in that order', () => {
    const renders = [
      shot(360, 'light'),
      shot(360, 'dark'),
      shot(736, 'dark'),
      shot(736, 'light'),
      shot(1024, 'light'),
      shot(1024, 'dark'),
    ]

    expect(screenshotRenders(renders).map((r) => `${String(r.width)} ${r.appearance}`)).toEqual([
      '736 light',
      '736 dark',
      '360 light',
    ])
  })

  it('falls back to the first renders when the agent chose other widths', () => {
    const renders = [shot(500, 'light'), shot(500, 'dark'), shot(900, 'light'), shot(900, 'dark')]

    expect(screenshotRenders(renders)).toEqual(renders.slice(0, 3))
  })

  it('skips renders without a screenshot', () => {
    expect(screenshotRenders([{ width: 736, appearance: 'light', contentHeight: 1 }])).toEqual([])
  })
})
