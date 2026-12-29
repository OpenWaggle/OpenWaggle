import { createHash } from 'node:crypto'
import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { describe, expect, it } from 'vitest'
import { makeVisualizationCheckEngine } from '../visualization-check-engine'
import type { VisualizationCheckBrowserLease } from '../visualization-check-browser-lease'

const SESSION = SessionId('engine-session')
const SOURCE_PATH = '/work/chart.html'
const FRAGMENT = '<div id="chart"><svg width="10" height="10"></svg></div>'

function engineFor(options: {
  readonly lease: VisualizationCheckBrowserLease
  readonly source: InlineVisualizationReadResult
}) {
  const reads: { sessionId: string; sourcePath: string }[] = []
  const engine = makeVisualizationCheckEngine({
    acquireBrowser: () => Promise.resolve(options.lease),
    readSource: (request) => {
      reads.push(request)
      return Promise.resolve(options.source)
    },
  })
  return { engine, reads }
}

function loaded(contents: string) {
  return {
    status: 'loaded',
    contents,
    sizeBytes: Buffer.byteLength(contents),
  } satisfies InlineVisualizationReadResult
}

describe('the Visualization check without a browser', () => {
  it.each([
    [{ state: 'installing', progress: '40% of 90 MiB' }, 'installing'],
    [{ state: 'unavailable', reason: 'no space left' }, 'unavailable'],
  ] as const)(
    'runs the static rules only while the browser is %s, and never renders',
    async (lease, state) => {
      const { engine, reads } = engineFor({ lease, source: loaded(FRAGMENT) })

      const result = await engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })

      expect(reads).toEqual([{ sessionId: SESSION, sourcePath: SOURCE_PATH }])
      expect(result.status).toBe('static-only')
      expect(result.browser.state).toBe(state)
      expect(result.renders).toEqual([])
      expect(result.errors).toEqual([])
      expect(result.findings).toEqual([])
      expect(result.referenceLine).toBe(`visualize{"path":"${SOURCE_PATH}"}`)
      expect(result.sourceSha256).toBe(createHash('sha256').update(FRAGMENT).digest('hex'))
    },
  )

  it('carries the download progress and the reason in the browser state', async () => {
    const installing = await engineFor({
      lease: { state: 'installing', progress: 'starting' },
      source: loaded(FRAGMENT),
    }).engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })
    expect(installing.browser).toEqual({ state: 'installing', progress: 'starting' })

    const unavailable = await engineFor({
      lease: { state: 'unavailable', reason: 'no space left' },
      source: loaded(FRAGMENT),
    }).engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })
    expect(unavailable.browser).toEqual({ state: 'unavailable', reason: 'no space left' })
  })

  it('fails a static rule it can see without a browser, and gives no reference line', async () => {
    const { engine } = engineFor({
      lease: { state: 'installing', progress: 'starting' },
      source: loaded('<div id="a" style="height:100vh"></div>'),
    })

    const result = await engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })

    expect(result.status).toBe('failed')
    expect(result.findings.map((finding) => finding.code)).toContain('viewport-height-unit')
    expect(result.referenceLine).toBeUndefined()
  })

  it('puts the title and mode in the reference line', async () => {
    const { engine } = engineFor({
      lease: { state: 'unavailable', reason: 'x' },
      source: loaded(FRAGMENT),
    })

    const result = await engine.check({
      sessionId: SESSION,
      sourcePath: SOURCE_PATH,
      title: 'Latency',
      mode: 'wide',
    })

    expect(result.referenceLine).toBe(
      `visualize{"path":"${SOURCE_PATH}","title":"Latency","mode":"wide"}`,
    )
  })

  it('fails a file name the frame cannot show, whatever the read said', async () => {
    const { engine } = engineFor({
      lease: { state: 'unavailable', reason: 'x' },
      source: { status: 'unavailable', reason: 'invalid-path' },
    })

    const result = await engine.check({ sessionId: SESSION, sourcePath: '/work/My Chart.html' })

    expect(result.status).toBe('failed')
    expect(result.findings.map((finding) => finding.code)).toEqual(['invalid-filename'])
  })
})

describe('the Visualization check of a source it cannot read', () => {
  it.each([
    ['missing', 'source-missing'],
    ['invalid-path', 'source-invalid-path'],
    ['too-large', 'source-too-large'],
    ['read-failed', 'source-read-failed'],
    ['session-missing', 'source-session-missing'],
  ] as const)('fails with a fix when the read says %s', async (reason, code) => {
    const { engine } = engineFor({
      lease: { state: 'unavailable', reason: 'x' },
      source: { status: 'unavailable', reason },
    })

    const result = await engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })

    expect(result.status).toBe('failed')
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({ severity: 'failure', code })
    expect(result.referenceLine).toBeUndefined()
    expect(result.renders).toEqual([])
  })
})
