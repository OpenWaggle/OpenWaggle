import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  check,
  codes,
  fixture,
  startCheckBrowser,
  stopCheckBrowser,
  TEST_TIMEOUT_MS,
} from './visualization-check-integration-support'
import { REAL_BROWSER_DOWNLOAD_TIMEOUT_MS } from './visualization-check-real-browser'

/** Fragments of the kinds models write, rendered in the transcript frame's document: what is clean and what fails (ADR 0111). The public web is answered locally (visualization-check-public-web.ts), so the test needs the browser download once and no network after it. The browser is obtained as the Host obtains it (visualization-check-real-browser.ts); a machine that cannot run it fails the test, as it should. */

describe('the Visualization check, on the Host headless browser', () => {
  beforeAll(async () => {
    const lease = await startCheckBrowser()
    expect(lease.state).toBe('ready')
  }, REAL_BROWSER_DOWNLOAD_TIMEOUT_MS)

  afterAll(async () => {
    await stopCheckBrowser()
  })

  it(
    'renders a plain SVG at every width in light and dark, with screenshots and the reference line',
    async () => {
      const result = await check('plain-svg', fixture('s15-plain-svg'), { all: true })

      expect(result).toMatchObject({
        status: 'clean',
        browser: { state: 'ready' },
        errors: [],
        referenceLine: 'visualize{"path":"/work/plain-svg.html"}',
      })
      expect(result.wouldEnd).toBeUndefined()
      expect(codes(result)).not.toContain('content-near-edge')
      expect(
        result.renders.map((render) => `${render.appearance}-${String(render.width)}`),
      ).toEqual(['light-360', 'light-736', 'light-1024', 'dark-360', 'dark-736', 'dark-1024'])
      for (const render of result.renders) {
        expect(render.contentHeight).toBeGreaterThan(40)
        expect(
          Buffer.from(render.screenshotBase64 ?? '', 'base64')
            .subarray(1, 4)
            .toString(),
        ).toBe('PNG')
      }
      // The check hands the frame the host's theme: the dark render is not the light one.
      const light = result.renders.find((render) => render.appearance === 'light')
      const dark = result.renders.find((render) => render.appearance === 'dark')
      expect(dark?.screenshotBase64).not.toBe(light?.screenshotBase64)
    },
    TEST_TIMEOUT_MS,
  )

  it.each([
    ['s01-d3-resizeobserver-redraw', 'a D3 chart that redraws from a ResizeObserver'],
    ['s02-chartjs-cdn', 'a Chart.js canvas'],
    ['s04-fetch-json', 'a fetch of public JSON'],
    ['s05-unpinned-tailwind', 'the Tailwind CDN script'],
    ['s06-plotly-offlist', 'Plotly from its own CDN'],
    ['s07-heavy-precompute', 'a 1.3 s synchronous precompute'],
    ['s08-raf-animation', 'a requestAnimationFrame loop'],
    ['s10-offlist-image', 'an image from another host'],
    ['s14-localstorage', 'a page that uses localStorage'],
  ])(
    'finds %s clean: %s',
    async (name) => {
      const result = await check(name.slice(4), fixture(name))

      expect(result.findings.filter((finding) => finding.severity === 'failure')).toEqual([])
      expect(result.errors).toEqual([])
      expect(result.status).toBe('clean')
      expect(result.wouldEnd).toBeUndefined()
      expect(codes(result)).not.toContain('content-near-edge')
      expect(result.renders[0]?.contentHeight).toBeGreaterThan(8)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'reports a stray rejected promise as an error, not as the end of the frame',
    async () => {
      const result = await check('stray-rejection', fixture('s12-promise-reject-ignored'))

      expect(result.status).toBe('failed')
      expect(codes(result)).toContain('unhandled-rejection')
      expect(result.errors).toEqual([
        expect.objectContaining({
          kind: 'unhandled-rejection',
          message: 'benign: optional prefetch failed',
        }),
      ])
      expect(result.wouldEnd).toBeUndefined()
      expect(codes(result)).not.toContain('content-near-edge')
      expect(result.referenceLine).toBeUndefined()
      expect(result.renders[0]?.screenshotBase64).toBeDefined()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'reports a Codex-only API a fragment calls as an uncaught error',
    async () => {
      const source = fixture('s09-openai-codex-api')
      const result = await check('codex-only', source)

      expect(result.status).toBe('failed')
      // The line is the file's, not the frame document's.
      const line = source.split('\n').findIndex((text) => text.includes('widgetState')) + 1
      expect(result.findings).toContainEqual(
        expect.objectContaining({ severity: 'failure', code: 'uncaught-error', line }),
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'fails a viewport-height unit statically and still renders the page',
    async () => {
      const result = await check('viewport-height', fixture('s13-vh-layout'))

      expect(result.status).toBe('failed')
      expect(codes(result)).toContain('viewport-height-unit')
      expect(result.renders).toHaveLength(1)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'applies default 16px padding, supports data-full-bleed opt-out, and warns when visible content sits flush against the frame edge',
    async () => {
      const defaultPadded = await check('default-padded', '<div>Padded by host base CSS</div>')
      const flush = await check('edge-flush', fixture('s16-edge-flush'))
      const fullBleedMap = await check('full-bleed-map', fixture('s18-full-bleed-map'))
      const fullBleedFlushText = await check(
        'full-bleed-flush-text',
        '<div data-full-bleed>Text sitting at the edge when full-bleed removes body padding</div>',
      )

      expect(defaultPadded.status).toBe('clean')
      expect(codes(defaultPadded)).not.toContain('content-near-edge')
      expect(flush.status).toBe('clean')
      expect(flush.findings).toContainEqual(
        expect.objectContaining({ severity: 'warning', code: 'content-near-edge' }),
      )
      expect(fullBleedMap.status).toBe('clean')
      expect(codes(fullBleedMap)).not.toContain('content-near-edge')
      expect(fullBleedFlushText.status).toBe('clean')
      expect(fullBleedFlushText.findings).toContainEqual(
        expect.objectContaining({ severity: 'warning', code: 'content-near-edge' }),
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'fails when visible text is clipped horizontally or overflows the frame, and exempts ellipsis and scroll containers',
    async () => {
      const clipped = await check('clipped-text', fixture('s17-horizontal-text-overflow'))
      expect(clipped.status).toBe('failed')
      expect(clipped.findings).toContainEqual(
        expect.objectContaining({ severity: 'failure', code: 'horizontal-text-overflow' }),
      )
      expect(clipped.referenceLine).toBeUndefined()

      const frameOverflow = await check(
        'frame-overflow-text',
        '<div style="white-space:nowrap;font-size:16px">This single uncontained heading line extends well past a narrow 360px frame without wrapping or scrolling</div>',
      )
      expect(frameOverflow.status).toBe('failed')
      expect(frameOverflow.findings).toContainEqual(
        expect.objectContaining({ severity: 'failure', code: 'horizontal-text-overflow' }),
      )

      const ellipsized = await check(
        'ellipsized-text',
        `<div style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${'Long_filename_segment_'.repeat(30)}</div>`,
      )
      expect(ellipsized.status).toBe('clean')
      expect(codes(ellipsized)).not.toContain('horizontal-text-overflow')

      const scrollableTable = await check(
        'scrollable-table',
        '<div class="table-responsive" style="overflow-x:auto"><table><tr><td style="white-space:nowrap">Column A value with plenty of horizontal width</td><td style="white-space:nowrap">Column B value with plenty of horizontal width</td><td style="white-space:nowrap">Column C value with plenty of horizontal width</td></tr></table></div>',
      )
      expect(scrollableTable.status).toBe('clean')
      expect(codes(scrollableTable)).not.toContain('horizontal-text-overflow')
    },
    TEST_TIMEOUT_MS,
  )
})
