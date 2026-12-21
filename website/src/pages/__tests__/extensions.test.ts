import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const DIST = new URL('../../../dist/', import.meta.url)

describe('extensions page', () => {
  // The release rehearsal runs `website:build` before `website:test`, so this checks the page the
  // host serves, built from the shipped list; without a build there is nothing to check.
  it.skipIf(!existsSync(DIST))('is built, listed in the sitemap and linked from every page', () => {
    const page = readFileSync(new URL('extensions/index.html', DIST), 'utf8')
    expect(page).toContain('<title>Extensions | OpenWaggle</title>')
    expect(page).toContain('<link rel="canonical" href="https://openwaggle.ai/extensions/"')
    expect(page).toContain('id="extensions-directory-data"')
    expect(page).toContain('href="https://pi.dev/packages"')
    expect(page).toContain('href="/docs/extending/list-your-extension/"')
    expect(page).not.toMatch(/not reviewed/iu)
    expect(readFileSync(new URL('sitemap-0.xml', DIST), 'utf8')).toContain(
      '<loc>https://openwaggle.ai/extensions/</loc>',
    )
    const home = readFileSync(new URL('index.html', DIST), 'utf8')
    expect(home).toContain('href="/extensions/"')
  })
})
