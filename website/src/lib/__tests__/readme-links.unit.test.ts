import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INSTALL_SCRIPT_URL } from '../install-command'

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

const README_URL = new URL('README.md', REPOSITORY_ROOT)
const README = readFileSync(README_URL, 'utf8')
const SITE_LINK = /https:\/\/openwaggle\.ai[^\s)"'<>]*/gu
const LOCAL_SOURCE = /\b(?:src|href)="(?!https?:|#)([^"]+)"/gu
/** `bun run website:capture-screenshots -- --readme` captures it (website-screenshot-readme.ts). */
const HERO_IMAGE = 'docs/media/readme/openwaggle-hive.png'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_SIGNATURE_START = 0
/** The IHDR chunk's width, right after the signature and the chunk's length and type. */
const PNG_WIDTH_OFFSET = 16
/** The 1600-pixel window at device scale 2, sharp on a high-density display. */
const MIN_HERO_WIDTH_PX = 3200
/** Every README view loads it; the captured image is about 420 kB. */
const MAX_HERO_BYTES = 1024 * 1024

// A GitHub link cannot carry ?ref=, so the README's links tell the website's statistics that a
// visitor came from GitHub (docs/specs/usage-statistics-campaign-measurement.md).
describe('README links to openwaggle.ai', () => {
  const links = README.match(SITE_LINK) ?? []

  it('tag every website link with utm_source=github', () => {
    const pages = links.filter((link) => !link.startsWith(INSTALL_SCRIPT_URL))
    expect(pages.length).toBeGreaterThan(0)
    for (const link of pages) {
      expect(new URL(link).searchParams.get('utm_source'), link).toBe('github')
    }
  })

  it('tag the install script with ?ref=github', () => {
    const scripts = links.filter((link) => link.startsWith(INSTALL_SCRIPT_URL))
    expect(scripts).toEqual([`${INSTALL_SCRIPT_URL}?ref=github`])
  })
})

describe('README media', () => {
  const sources = [...README.matchAll(LOCAL_SOURCE)].map(([, source]) => source ?? '')

  // The hero was an animated GIF linking an MP4, which GitHub only opened as a file page.
  it('open with the captured Hive screenshot, not an animation or a video', () => {
    expect(sources).toContain(HERO_IMAGE)
    expect(sources.filter((source) => /\.(?:gif|mp4|webm|mov)$/iu.test(source))).toEqual([])
  })

  it('exist in the repository, and the hero is a 2x PNG small enough to load at once', () => {
    for (const source of sources) {
      expect(existsSync(new URL(source, REPOSITORY_ROOT)), source).toBe(true)
    }
    const hero = readFileSync(new URL(HERO_IMAGE, REPOSITORY_ROOT))
    expect(hero.subarray(PNG_SIGNATURE_START, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE)
    expect(hero.readUInt32BE(PNG_WIDTH_OFFSET)).toBeGreaterThanOrEqual(MIN_HERO_WIDTH_PX)
    expect(hero.byteLength).toBeLessThan(MAX_HERO_BYTES)
  })
})
