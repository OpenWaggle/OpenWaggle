// The page and its entry are Astro files, which the root unit tier cannot render, so their markup
// is checked from source: the hooks the browser script needs and the lines the page must carry.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EXTENSION_ENTRY_FIELDS, EXTENSIONS_PAGE_DATA_ID } from '../extensions-page-client'

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

const ENTRY = readFileSync(
  new URL('website/src/components/extensions/ExtensionEntry.astro', REPOSITORY_ROOT),
  'utf8',
)
const PAGE = readFileSync(
  new URL('website/src/pages/extensions/index.astro', REPOSITORY_ROOT),
  'utf8',
)

describe('the extensions page markup', () => {
  it('renders every entry field the browser fills, and no other', () => {
    const fields = [...ENTRY.matchAll(/data-field="([^"]+)"/gu)].map(([, name]) => name)
    expect(new Set(fields)).toEqual(new Set(EXTENSION_ENTRY_FIELDS))
    expect(ENTRY).toMatch(/data-field="install-source" data-copy=/u)
    expect(ENTRY).toMatch(/data-field="install-command" data-copy=/u)
  })

  it('opens the repository and the report form in a new tab, without an opener', () => {
    for (const field of ['repository', 'report']) {
      const link = new RegExp(`<a\\s[^>]*data-field="${field}"[^>]*>`, 'u').exec(ENTRY)?.[0]
      expect(link).toContain('target="_blank"')
      expect(link).toContain('rel="noopener noreferrer"')
    }
    expect(ENTRY).toContain('aria-label={view?.reportLabel}')
  })

  it.each([
    'data-extensions-list',
    'data-extensions-controls',
    'data-extensions-count',
    'data-extensions-empty',
    'data-extensions-loading',
    'data-extensions-no-match',
    'data-extension-entry-template',
    'data-extension-filter',
    'data-extension-sort',
    'data-extension-layout="list"',
    'data-extension-layout="grid"',
  ])('carries the %s hook', (hook) => {
    expect(PAGE).toContain(hook)
  })

  it('embeds the built list as data and loads its script from the source tree', () => {
    expect(EXTENSIONS_PAGE_DATA_ID).toBe('extensions-directory-data')
    expect(PAGE).toMatch(
      /<script type="application\/json" id=\{EXTENSIONS_PAGE_DATA_ID\} is:inline set:html=\{extensionDirectoryDataBlock\(directory\)\} \/>/u,
    )
    expect(PAGE).toMatch(
      /<script>\s*import \{[^}]*enhanceExtensionsPage[^}]*\} from '\.\.\/\.\.\/lib\/extensions-page-client'/u,
    )
  })

  it.each([
    'An extension runs code on your computer with your permissions. Install only what you trust. OpenWaggle reviews nothing.',
    'Looking for Pi packages? They are listed on <a href={PI_PACKAGES_URL}',
    '<a href={LIST_YOUR_EXTENSION_DOCS_PATH}',
  ])('says %s', (text) => {
    expect(PAGE).toContain(text)
  })
})
