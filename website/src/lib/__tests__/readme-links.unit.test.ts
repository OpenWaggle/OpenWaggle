import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INSTALL_SCRIPT_URL } from '../install-command'

const README_URL = new URL('../../../../README.md', import.meta.url)
const README = readFileSync(README_URL, 'utf8')
const SITE_LINK = /https:\/\/openwaggle\.ai[^\s)"'<>]*/gu
const LOCAL_SOURCE = /\b(?:src|href)="(?!https?:|#)([^"]+)"/gu
/** GitHub renders a README image only under its own size limit, and a page loads it at once. */
const MAX_README_IMAGE_BYTES = 5 * 1024 * 1024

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
  it('exist in the repository, and images stay small enough for GitHub to show', () => {
    const sources = [...README.matchAll(LOCAL_SOURCE)].map(([, source]) => source ?? '')
    expect(sources).toContain('docs/media/readme/openwaggle-hive-loop.gif')
    for (const source of sources) {
      const file = new URL(`../../../../${source}`, import.meta.url)
      expect(existsSync(file), source).toBe(true)
      if (source.endsWith('.gif')) {
        expect(readFileSync(file).byteLength, source).toBeLessThan(MAX_README_IMAGE_BYTES)
      }
    }
  })
})
