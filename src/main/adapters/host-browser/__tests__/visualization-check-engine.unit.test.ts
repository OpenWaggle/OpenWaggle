import { createHash } from 'node:crypto'
import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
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
  const acquireBrowser = vi.fn(() => Promise.resolve(options.lease))
  const engine = makeVisualizationCheckEngine({
    acquireBrowser,
    readSource: (request) => {
      reads.push(request)
      return Promise.resolve(options.source)
    },
  })
  return { engine, reads, acquireBrowser }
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

  it('preserves static failures and returns unavailable when the browser crashes during render', async () => {
    const newContextFailure = fromPartial<Browser>({
      newContext: vi.fn(async () => {
        throw new Error('target closed')
      }),
    })
    const gotoFailure = fromPartial<Browser>({
      newContext: vi.fn(async () =>
        fromPartial<BrowserContext>({
          newPage: vi.fn(async () =>
            fromPartial<Page>({
              on: vi.fn(),
              goto: vi.fn(async () => {
                throw new Error('browser crashed during goto')
              }),
            }),
          ),
          route: vi.fn(async () => undefined),
          routeWebSocket: vi.fn(async () => undefined),
          close: vi.fn(async () => undefined),
        }),
      ),
    })

    for (const browser of [newContextFailure, gotoFailure]) {
      const { engine } = engineFor({
        lease: { state: 'ready', browser },
        source: loaded('<div id="a" style="height:100vh"></div>'),
      })

      const result = await engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })

      expect(result.status).toBe('failed')
      expect(result.browser.state).toBe('unavailable')
      expect(result.findings.map((finding) => finding.code)).toContain('viewport-height-unit')
      expect(result.renders).toEqual([])
    }

    const { engine: cleanEngine } = engineFor({
      lease: { state: 'ready', browser: newContextFailure },
      source: loaded(FRAGMENT),
    })
    const cleanResult = await cleanEngine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })
    expect(cleanResult.status).toBe('static-only')
    expect(cleanResult.browser.state).toBe('unavailable')
  })

  it('reports both the bad file name and the read failure when unreadable', async () => {
    const { engine: invalidPathEngine, acquireBrowser: acquireInvalid } = engineFor({
      lease: { state: 'unavailable', reason: 'x' },
      source: { status: 'unavailable', reason: 'invalid-path' },
    })

    const invalidResult = await invalidPathEngine.check({
      sessionId: SESSION,
      sourcePath: '/work/My Chart.html',
    })

    expect(invalidResult.status).toBe('failed')
    expect(invalidResult.findings.map((finding) => finding.code)).toEqual([
      'invalid-filename',
      'source-invalid-path',
    ])
    expect(acquireInvalid).not.toHaveBeenCalled()

    const { engine: missingEngine } = engineFor({
      lease: { state: 'unavailable', reason: 'x' },
      source: { status: 'unavailable', reason: 'missing' },
    })
    const missingResult = await missingEngine.check({
      sessionId: SESSION,
      sourcePath: '/work/My Chart.html',
    })
    expect(missingResult.findings.map((finding) => finding.code)).toEqual([
      'invalid-filename',
      'source-missing',
    ])
  })

  it('closes the Playwright context and exits poll loops promptly when aborted', async () => {
    const controller = new AbortController()
    const contextClosed = vi.fn(async () => undefined)
    let pageEvaluated = false
    const browser = fromPartial<Browser>({
      newContext: vi.fn(async () =>
        fromPartial<BrowserContext>({
          newPage: vi.fn(async () =>
            fromPartial<Page>({
              on: vi.fn(),
              goto: vi.fn(async () => null),
              evaluate: vi.fn(async () => {
                if (!pageEvaluated) {
                  pageEvaluated = true
                  controller.abort()
                }
                return null
              }),
              frames: vi.fn(() => []),
              mainFrame: vi.fn(),
            }),
          ),
          route: vi.fn(async () => undefined),
          routeWebSocket: vi.fn(async () => undefined),
          close: contextClosed,
        }),
      ),
    })

    const { engine } = engineFor({
      lease: { state: 'ready', browser },
      source: loaded(FRAGMENT),
    })
    const result = await engine.check({
      sessionId: SESSION,
      sourcePath: SOURCE_PATH,
      widths: [360, 736],
      appearances: ['light'],
      signal: controller.signal,
    })

    expect(contextClosed).toHaveBeenCalled()
    expect(result.browser).toEqual({
      state: 'unavailable',
      reason: 'The visualization check was aborted.',
    })
    expect(result.renders).toEqual([])
  })

  it('skips acquiring the browser when the AbortSignal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const { engine, acquireBrowser } = engineFor({
      lease: { state: 'unavailable', reason: 'unused' },
      source: loaded(FRAGMENT),
    })

    const result = await engine.check({
      sessionId: SESSION,
      sourcePath: SOURCE_PATH,
      signal: controller.signal,
    })

    expect(acquireBrowser).not.toHaveBeenCalled()
    expect(result.browser).toEqual({
      state: 'unavailable',
      reason: 'The visualization check was aborted.',
    })
  })
})

describe('the Visualization check of a source it cannot read', () => {
  it.each([
    ['missing', 'source-missing'],
    ['invalid-path', 'source-invalid-path'],
    ['too-large', 'source-too-large'],
    ['read-failed', 'source-read-failed'],
    ['session-missing', 'source-session-missing'],
  ] as const)(
    'fails with a fix when the read says %s, without acquiring the browser',
    async (reason, code) => {
      const { engine, acquireBrowser } = engineFor({
        lease: { state: 'unavailable', reason: 'x' },
        source: { status: 'unavailable', reason },
      })

      const result = await engine.check({ sessionId: SESSION, sourcePath: SOURCE_PATH })

      expect(acquireBrowser).not.toHaveBeenCalled()
      expect(result.status).toBe('failed')
      expect(result.findings).toHaveLength(1)
      expect(result.findings[0]).toMatchObject({ severity: 'failure', code })
      expect(result.browser.state).toBe('unavailable')
      expect(result.referenceLine).toBeUndefined()
      expect(result.renders).toEqual([])
    },
  )
})
