import { createHash } from 'node:crypto'
import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { HostHeadlessBrowserShape } from '../../ports/host-headless-browser'
import { makeInlineVisualizationCheck } from '../inline-visualization-check'

const SESSION = SessionId('viz-check-session')
const OTHER_SESSION = SessionId('other-session')
const SOURCE_PATH = '/work/chart.html'
const CONTENTS = '<div id="chart">hello — UTF-8 ✓</div>'
const EXPECTED_SHA256 = createHash('sha256').update(CONTENTS, 'utf8').digest('hex')

function loaded(contents: string) {
  return {
    status: 'loaded',
    contents,
    sizeBytes: Buffer.byteLength(contents, 'utf8'),
  } satisfies InlineVisualizationReadResult
}

function makeCheck(
  result: VisualizationCheckResult | Error,
  readSource: (
    sessionId: SessionId,
    sourcePath: string,
  ) => Promise<InlineVisualizationReadResult> = () => Promise.resolve(loaded(CONTENTS)),
) {
  let readCalls = 0
  const checkVisualization: HostHeadlessBrowserShape['checkVisualization'] = async (
    _request,
    read,
  ) => {
    await read({ sessionId: SESSION, sourcePath: SOURCE_PATH })
    if (result instanceof Error) throw result
    return result
  }
  const browser = fromPartial<HostHeadlessBrowserShape>({ checkVisualization })
  const service = makeInlineVisualizationCheck({
    browser,
    readSource: (sessionId, sourcePath) => {
      readCalls += 1
      return readSource(sessionId, sourcePath)
    },
  })
  return { service, getReadCalls: () => readCalls }
}

describe('makeInlineVisualizationCheck', () => {
  it.each(['clean', 'static-only'] as const)(
    'records UTF-8 hex SHA-256 in wasChecked when status is %s',
    async (status) => {
      const { service, getReadCalls } = makeCheck({
        status,
        sourceSha256: EXPECTED_SHA256,
        findings: [],
        errors: [],
        renders: [],
        browser: status === 'clean' ? { state: 'ready' } : { state: 'installing' },
      })

      const result = await Effect.runPromise(
        service.check({ sessionId: SESSION, sourcePath: SOURCE_PATH }),
      )

      expect(result.status).toBe(status)
      expect(getReadCalls()).toBe(1)
      expect(
        await Effect.runPromise(
          service.wasChecked({
            sessionId: SESSION,
            sourcePath: SOURCE_PATH,
            sourceSha256: EXPECTED_SHA256,
          }),
        ),
      ).toBe(true)
      expect(
        await Effect.runPromise(
          service.wasChecked({
            sessionId: OTHER_SESSION,
            sourcePath: SOURCE_PATH,
            sourceSha256: EXPECTED_SHA256,
          }),
        ),
      ).toBe(false)
      expect(
        await Effect.runPromise(
          service.wasChecked({
            sessionId: SESSION,
            sourcePath: SOURCE_PATH,
            sourceSha256: createHash('sha256').update('changed', 'utf8').digest('hex'),
          }),
        ),
      ).toBe(false)
    },
  )

  it('does not record failed checks in wasChecked', async () => {
    const { service } = makeCheck({
      status: 'failed',
      sourceSha256: EXPECTED_SHA256,
      findings: [{ severity: 'failure', code: 'blank-render', message: 'blank' }],
      errors: [],
      renders: [],
      browser: { state: 'ready' },
    })

    await Effect.runPromise(service.check({ sessionId: SESSION, sourcePath: SOURCE_PATH }))

    expect(
      await Effect.runPromise(
        service.wasChecked({
          sessionId: SESSION,
          sourcePath: SOURCE_PATH,
          sourceSha256: EXPECTED_SHA256,
        }),
      ),
    ).toBe(false)
  })

  it('returns static-only with UTF-8 hex SHA-256 without recording when the browser module throws', async () => {
    const { service } = makeCheck(new Error('module load failed'))

    const result = await Effect.runPromise(
      service.check({ sessionId: SESSION, sourcePath: SOURCE_PATH }),
    )

    expect(result).toMatchObject({
      status: 'static-only',
      sourceSha256: EXPECTED_SHA256,
      browser: { state: 'unavailable', reason: 'module load failed' },
    })
    expect(
      await Effect.runPromise(
        service.wasChecked({
          sessionId: SESSION,
          sourcePath: SOURCE_PATH,
          sourceSha256: EXPECTED_SHA256,
        }),
      ),
    ).toBe(false)
  })

  it('returns failed when both source read and browser module fail', async () => {
    const { service } = makeCheck(new Error('boom'), () => Promise.reject(new Error('no session')))

    const result = await Effect.runPromise(
      service.check({ sessionId: SESSION, sourcePath: SOURCE_PATH }),
    )

    expect(result.status).toBe('failed')
    expect(result.findings[0]?.code).toBe('source-unreadable')
    expect(result.browser).toEqual({ state: 'unavailable', reason: 'boom' })
  })
})
