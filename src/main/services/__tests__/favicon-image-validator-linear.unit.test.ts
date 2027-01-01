import { describe, expect, it } from 'vitest'
import {
  encodeSafeImageDataUrl,
  extractFaviconCandidatesFromHtml,
} from '../favicon-image-validator'

const PROJECT_FILE_BYTES = 512 * 1024
const LIMITS = { maxBytes: PROJECT_FILE_BYTES, maxSvgBytes: PROJECT_FILE_BYTES }
// Before the patterns were made linear these took 15 s to minutes; now each takes milliseconds.
const BUDGET_MS = 1_000

function elapsedMs(run: () => unknown) {
  const start = performance.now()
  run()
  return performance.now() - start
}

const svg = (text: string) => new TextEncoder().encode(text)

/*
 * A project icon is a file from any cloned repository, up to 512 KB, scanned in the main process,
 * so each scan must stay linear on hostile text (PR #825 review, P1).
 */
describe('favicon validation on hostile 512 KB input', () => {
  it.each([
    [
      'an SVG url( followed by spaces',
      () => encodeSafeImageDataUrl(svg(`<svg>url(${' '.repeat(PROJECT_FILE_BYTES - 16)}`), LIMITS),
    ],
    [
      'an SVG href= followed by spaces',
      () => encodeSafeImageDataUrl(svg(`<svg>href=${' '.repeat(PROJECT_FILE_BYTES - 16)}`), LIMITS),
    ],
    [
      'a page of <link with no >',
      () => extractFaviconCandidatesFromHtml('<link '.repeat(PROJECT_FILE_BYTES / 6)),
    ],
    [
      'a link tag with one long attribute name',
      () => extractFaviconCandidatesFromHtml(`<link ${'a'.repeat(PROJECT_FILE_BYTES)}>`),
    ],
  ])('scans %s in linear time', (_case, run) => {
    expect(elapsedMs(run)).toBeLessThan(BUDGET_MS)
  })

  it('still refuses an SVG that loads a remote URL through quotes and spaces', () => {
    expect(
      encodeSafeImageDataUrl(
        svg(`<svg><rect style="fill:url( ' https://x.test/a')"/></svg>`),
        LIMITS,
      ),
    ).toBeNull()
    expect(encodeSafeImageDataUrl(svg(`<svg><a href = " //x.test">x</a></svg>`), LIMITS)).toBeNull()
  })

  it('still reads the icon links of an ordinary page', () => {
    expect(
      extractFaviconCandidatesFromHtml('<head><link rel="icon" href="/favicon.svg"></head>'),
    ).toEqual(['/favicon.svg'])
  })
})
