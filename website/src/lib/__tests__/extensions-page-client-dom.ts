// The extensions page as the build renders it, for the browser script's jsdom tests.
import { EXTENSION_CATEGORIES } from '../../../../src/shared/extensions-directory/contract'
import type {
  ExtensionDirectory,
  ExtensionDirectoryEntry,
} from '../../../../src/shared/extensions-directory/contract'
import { extensionDirectoryDataBlock, extensionEntryView } from '../extensions-page'
import {
  EXTENSION_ENTRY_FIELDS,
  EXTENSIONS_PAGE_DATA_ID,
  fillExtensionEntry,
} from '../extensions-page-client'

const VALUE_FIELDS = new Set(['stars', 'downloads', 'repository'])
const COPY_FIELDS = new Set(['install-source', 'install-command'])

/** The entry template's shape: every field ExtensionEntry.astro renders, by the same rules. */
function fieldMarkup(field: string) {
  if (field === 'repository') {
    return '<a data-field="repository" href="#"><span data-field-value></span></a>'
  }
  if (field === 'report') return '<a data-field="report" href="#"><span>Report</span></a>'
  if (VALUE_FIELDS.has(field)) {
    return `<span data-field="${field}"><span data-field-value></span></span>`
  }
  if (COPY_FIELDS.has(field)) {
    return `<div><code data-field="${field}" data-copy="${field}"></code></div>`
  }
  return `<span data-field="${field}"></span>`
}

const ENTRY_TEMPLATE = `<li class="extension-entry">${EXTENSION_ENTRY_FIELDS.map(fieldMarkup).join('')}<details><summary>Install</summary></details></li>`

export function entry(overrides: Partial<ExtensionDirectoryEntry> & { readonly id: string }) {
  const value: ExtensionDirectoryEntry = {
    name: overrides.id,
    description: null,
    author: 'someone',
    category: 'workflow',
    version: '1.0.0',
    source: { kind: 'npm', packageName: overrides.id },
    repository: `https://github.com/someone/${overrides.id}`,
    stars: 0,
    monthlyDownloads: 0,
    updatedAt: '2026-12-01T00:00:00Z',
    publishedAt: '2026-01-01T00:00:00Z',
    label: null,
    ...overrides,
  }
  return value
}

export function list(entries: readonly ExtensionDirectoryEntry[]) {
  const value: ExtensionDirectory = {
    formatVersion: 1,
    generatedAt: '2026-12-21T00:00:00Z',
    entries,
  }
  return value
}

export const BUILT = list([
  entry({
    id: 'kanban',
    name: 'Kanban',
    stars: 1240,
    monthlyDownloads: null,
    category: 'workflow',
  }),
  entry({ id: 'vault', name: 'Vault', stars: 412, monthlyDownloads: 8310, category: 'memory' }),
  entry({
    id: 'issues',
    name: 'Issues',
    stars: 388,
    monthlyDownloads: 12_040,
    category: 'workflow',
  }),
])

/** The page as the build renders it: the chips, the controls, and the entries in popular order. */
export function renderPage(
  directory: ExtensionDirectory,
  options: { readonly pending?: boolean } = {},
) {
  const filters = ['all', ...EXTENSION_CATEGORIES, 'other']
    .map((id) => `<button data-extension-filter="${id}" aria-pressed="false">${id}</button>`)
    .join('')
  document.body.innerHTML = `
    <div data-extensions-page>
      <span data-extensions-count></span>
      <div data-extensions-controls hidden>
        ${filters}
        <select data-extension-sort>
          <option value="popular">Most popular</option><option value="downloads">Most downloaded</option>
          <option value="updated">Recently updated</option><option value="newest">Newest</option><option value="name">A–Z</option>
        </select>
        <button data-extension-layout="list"></button><button data-extension-layout="grid"></button>
      </div>
      <ul data-extensions-list data-layout="list"></ul>
      <p data-extensions-no-match hidden>No extension in <span data-extensions-no-match-category></span></p>
      <p data-extensions-loading ${options.pending === true ? '' : 'hidden'}>Loading</p>
      <div data-extensions-empty hidden></div>
      <template data-extension-entry-template>${ENTRY_TEMPLATE}</template>
      <script type="application/json" id="${EXTENSIONS_PAGE_DATA_ID}">${extensionDirectoryDataBlock(directory)}</script>
    </div>`
  const listElement = document.querySelector<HTMLElement>('[data-extensions-list]')
  const template = document.querySelector('template')
  for (const each of directory.entries.toSorted((a, b) => (b.stars ?? -1) - (a.stars ?? -1))) {
    const clone = template?.content.firstElementChild?.cloneNode(true)
    if (!(clone instanceof HTMLElement)) throw new Error('The entry template is missing.')
    fillExtensionEntry(clone, extensionEntryView(each))
    listElement?.append(clone)
  }
}

export function query<T extends Element>(selector: string, type: new () => T) {
  const found = document.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`${selector} is missing.`)
  return found
}

export function shownIds() {
  return [...document.querySelectorAll<HTMLElement>('[data-extensions-list] > li')]
    .filter((element) => !element.hidden)
    .map((element) => element.dataset.extensionId)
}
