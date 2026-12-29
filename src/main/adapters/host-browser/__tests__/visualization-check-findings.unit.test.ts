import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import { describe, expect, it } from 'vitest'
import {
  BLANK_CONTENT_HEIGHT,
  blankFinding,
  distinctErrors,
  errorFindings,
  frameEndFinding,
} from '../visualization-check-findings'

function frameError(
  overrides: Partial<InlineVisualizationFrameError> & Pick<InlineVisualizationFrameError, 'kind'>,
) {
  const error: InlineVisualizationFrameError = {
    phase: 'load',
    errorType: 'unknown',
    message: 'boom',
    ...overrides,
  }
  return error
}

function only(error: InlineVisualizationFrameError) {
  const findings = errorFindings([error])
  expect(findings).toHaveLength(1)
  return findings[0]
}

describe('the findings of what a frame reported', () => {
  it('fails an uncaught error with its type and line', () => {
    const finding = only(
      frameError({
        kind: 'script-error',
        errorType: 'TypeError',
        message: 'x is not a function',
        line: 12,
      }),
    )
    expect(finding).toMatchObject({ severity: 'failure', code: 'uncaught-error', line: 12 })
    expect(finding?.message).toBe('Uncaught TypeError (line 12): x is not a function')
  })

  it('explains the opaque "Script error." of a cross-origin script', () => {
    const finding = only(frameError({ kind: 'script-error', message: 'Script error.' }))
    expect(finding?.message).toContain('crossorigin="anonymous"')
  })

  it('fails an unhandled rejection, which does not end the frame', () => {
    const finding = only(frameError({ kind: 'unhandled-rejection', message: 'nope' }))
    expect(finding).toMatchObject({ severity: 'failure', code: 'unhandled-rejection' })
  })

  it.each([
    ['Failed to load script', 'script-load-failed', 'failure'],
    ['Failed to load link', 'stylesheet-load-failed', 'failure'],
    ['Failed to load img', 'image-load-failed', 'warning'],
  ] as const)('treats "%s" as %s (%s)', (message, code, severity) => {
    const finding = only(frameError({ kind: 'load-failed', message, url: 'https://a.test/x' }))
    expect(finding).toMatchObject({ code, severity })
    expect(finding?.message).toContain('https://a.test/x')
  })

  it('warns, and does not fail, on a failed fetch', () => {
    const finding = only(
      frameError({
        kind: 'load-failed',
        message: 'Failed to fetch: https://a.test/d.json (HTTP 404)',
      }),
    )
    expect(finding).toMatchObject({ severity: 'warning', code: 'request-failed' })
  })

  it('fails a script or stylesheet the policy refused and warns for other refusals', () => {
    expect(
      only(
        frameError({
          kind: 'request-refused',
          message: 'Refused by script-src: http://a.test/x.js',
        }),
      ),
    ).toMatchObject({ severity: 'failure', code: 'resource-refused' })
    expect(
      only(
        frameError({
          kind: 'request-refused',
          message: 'Refused: http://10.0.0.1/ is on this computer',
        }),
      ),
    ).toMatchObject({ severity: 'warning', code: 'request-refused' })
  })

  it('reports each distinct finding once', () => {
    const same = frameError({ kind: 'unhandled-rejection', message: 'same' })
    expect(errorFindings([same, { ...same }, { ...same, message: 'other' }])).toHaveLength(2)
  })
})

describe('the same error at another width', () => {
  it('is one error', () => {
    const error = frameError({ kind: 'script-error', message: 'x', line: 3 })
    expect(distinctErrors([error, { ...error }, { ...error, line: 4 }])).toHaveLength(2)
  })
})

describe('the end of a frame', () => {
  it.each(['navigated', 'protocol-lost', 'unresponsive'] as const)('fails when it %s', (reason) => {
    expect(frameEndFinding(reason)).toMatchObject({
      severity: 'failure',
      code: `frame-ended-${reason}`,
    })
  })

  it('tells how to avoid a hang', () => {
    expect(frameEndFinding('unresponsive').message).toContain('in chunks')
  })
})

describe('a blank page', () => {
  it('is no failure when it has height and paints', () => {
    expect(blankFinding(BLANK_CONTENT_HEIGHT, true)).toBeNull()
  })

  it('fails when the page has no height', () => {
    const finding = blankFinding(BLANK_CONTENT_HEIGHT - 1, true)
    expect(finding).toMatchObject({ severity: 'failure', code: 'blank-render' })
    expect(finding?.message).toContain('px tall')
  })

  it('fails when it has height and paints nothing', () => {
    expect(blankFinding(400, false)?.message).toContain('paints nothing')
  })
})
