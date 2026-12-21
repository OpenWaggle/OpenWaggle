// The extensions page in the browser: category chips, the sort menu and the list/grid switch over
// the entries the page was built with, Copy buttons on the install lines, and a refresh from the
// same-origin list. The build reads the published list, so without JavaScript the page lists what
// was published when it was built, most popular first. When the build could not read it and fell
// back to the committed empty copy, the page says it is loading until the refresh answers.
import {
  browseExtensionDirectory,
  type ExtensionDirectoryFilter,
  type ExtensionDirectoryLayout,
  type ExtensionDirectorySort,
  extensionDirectoryFilters,
  isExtensionDirectoryLayout,
  isExtensionDirectorySort,
} from '../../../src/shared/extensions-directory/browse'
import type { ExtensionDirectory } from '../../../src/shared/extensions-directory/contract'
import {
  DEFAULT_EXTENSION_DIRECTORY_SORT,
  type ExtensionEntryView,
  extensionEntryView,
  fetchExtensionDirectory,
  readExtensionDirectoryDataBlock,
  readStoredExtensionsLayout,
  sameExtensionDirectory,
  storeExtensionsLayout,
} from './extensions-page'
import { addCopyButtons } from './extensions-page-copy'
import { type ExtensionsListStatus, showListState } from './extensions-page-list-state'

export const EXTENSIONS_PAGE_DATA_ID = 'extensions-directory-data'

/** The `data-field` names an entry's markup carries; `ExtensionEntry.astro` renders each one. */
export const EXTENSION_ENTRY_FIELDS = [
  'initial',
  'name',
  'label',
  'description',
  'stars',
  'downloads',
  'popularity',
  'category',
  'author',
  'source',
  'version',
  'repository',
  'report',
  'install-source',
  'install-command',
] as const

type ExtensionEntryField = (typeof EXTENSION_ENTRY_FIELDS)[number]

const TEXT_FIELDS: Readonly<
  Record<
    Exclude<ExtensionEntryField, 'label' | 'repository' | 'report'>,
    (view: ExtensionEntryView) => string | null
  >
> = {
  initial: (view) => view.initial,
  name: (view) => view.name,
  description: (view) => view.description,
  stars: (view) => view.stars,
  downloads: (view) => view.downloads,
  popularity: (view) => view.popularity,
  category: (view) => view.category,
  author: (view) => view.author,
  source: (view) => view.source,
  version: (view) => view.version,
  'install-source': (view) => view.installSource,
  'install-command': (view) => view.installCommand,
}

function isTextField(name: string): name is keyof typeof TEXT_FIELDS {
  return Object.hasOwn(TEXT_FIELDS, name)
}

/** Sets a field's text: on its `[data-field-value]` child when it has one, else on itself. */
function setFieldText(element: HTMLElement, value: string | null) {
  element.hidden = value === null
  const target = element.querySelector<HTMLElement>('[data-field-value]') ?? element
  target.textContent = value ?? ''
}

/** Fills an entry element made from the page's template with one entry. */
export function fillExtensionEntry(element: HTMLElement, view: ExtensionEntryView) {
  element.dataset.extensionId = view.id
  for (const field of element.querySelectorAll<HTMLElement>('[data-field]')) {
    const name = field.dataset.field ?? ''
    if (name === 'label') {
      setFieldText(field, view.label)
      field.title = view.labelDescription ?? ''
      field.dataset.labelKind = view.labelKind ?? ''
      continue
    }
    if (name === 'repository') {
      setFieldText(field, view.repositoryLabel)
      field.setAttribute('href', view.repository)
      continue
    }
    if (name === 'report') {
      field.setAttribute('href', view.reportUrl)
      field.setAttribute('aria-label', view.reportLabel)
      continue
    }
    if (isTextField(name)) setFieldText(field, TEXT_FIELDS[name](view))
  }
}

interface PageElements {
  readonly list: HTMLElement
  readonly template: HTMLTemplateElement
  readonly controls: HTMLElement | null
  readonly count: HTMLElement | null
  readonly empty: HTMLElement | null
  readonly loading: HTMLElement | null
  readonly noMatch: HTMLElement | null
  readonly noMatchCategory: HTMLElement | null
  readonly sort: HTMLSelectElement | null
  readonly filters: readonly HTMLElement[]
  readonly layouts: readonly HTMLElement[]
}

function pageElements(root: Document | HTMLElement) {
  const list = root.querySelector<HTMLElement>('[data-extensions-list]')
  const template = root.querySelector('template[data-extension-entry-template]')
  if (!list || !(template instanceof HTMLTemplateElement)) return null
  const sort = root.querySelector('[data-extension-sort]')
  const elements: PageElements = {
    list,
    template,
    controls: root.querySelector('[data-extensions-controls]'),
    count: root.querySelector('[data-extensions-count]'),
    empty: root.querySelector('[data-extensions-empty]'),
    loading: root.querySelector('[data-extensions-loading]'),
    noMatch: root.querySelector('[data-extensions-no-match]'),
    noMatchCategory: root.querySelector('[data-extensions-no-match-category]'),
    sort: sort instanceof HTMLSelectElement ? sort : null,
    filters: [...root.querySelectorAll<HTMLElement>('[data-extension-filter]')],
    layouts: [...root.querySelectorAll<HTMLElement>('[data-extension-layout]')],
  }
  return elements
}

/** One install panel open at a time; Escape or a press elsewhere closes it. */
function closeInstallPanelsOnLeave(root: Document | HTMLElement, list: HTMLElement) {
  const openPanels = () => [...list.querySelectorAll<HTMLDetailsElement>('details[open]')]
  const document = root.ownerDocument ?? root
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    for (const panel of openPanels()) {
      panel.open = false
      panel.querySelector('summary')?.focus()
    }
  })
  document.addEventListener('click', (event) => {
    const target = event.target
    for (const panel of openPanels()) {
      if (!(target instanceof Node) || !panel.contains(target)) panel.open = false
    }
  })
}

export interface ExtensionsPageEnvironment {
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>
  readonly clipboard?: Pick<Clipboard, 'writeText'>
}

export interface ExtensionsPageController {
  /** Settles once the same-origin refresh has finished, whether or not it changed the list. */
  readonly refreshed: Promise<void>
}

function entryElement(template: HTMLTemplateElement, view: ExtensionEntryView) {
  const clone = template.content.firstElementChild?.cloneNode(true)
  if (!(clone instanceof HTMLElement)) return null
  fillExtensionEntry(clone, view)
  return clone
}

/**
 * Wires the page. Returns null when the page's markup is missing. The chips, the sort and the
 * layout keep their choice when the refresh replaces the list.
 */
export function enhanceExtensionsPage(
  root: Document | HTMLElement,
  environment: ExtensionsPageEnvironment,
) {
  const elements = pageElements(root)
  const dataBlock = root.querySelector(`#${EXTENSIONS_PAGE_DATA_ID}`)
  const built = readExtensionDirectoryDataBlock(dataBlock?.textContent)
  if (!elements || !built) return null
  let directory: ExtensionDirectory = built
  let filter: ExtensionDirectoryFilter = 'all'
  let sort: ExtensionDirectorySort = DEFAULT_EXTENSION_DIRECTORY_SORT
  let layout: ExtensionDirectoryLayout = readStoredExtensionsLayout(environment.storage)
  let status: ExtensionsListStatus = elements.loading?.hidden === false ? 'pending' : 'ready'
  const byId = new Map<string, HTMLElement>()
  for (const element of elements.list.querySelectorAll<HTMLElement>('[data-extension-id]')) {
    byId.set(element.dataset.extensionId ?? '', element)
  }

  const render = () => {
    const filters = extensionDirectoryFilters(directory.entries)
    if (!filters.includes(filter)) filter = 'all'
    for (const chip of elements.filters) {
      const value = chip.dataset.extensionFilter
      chip.hidden = !filters.some((each) => each === value)
      chip.setAttribute('aria-pressed', String(value === filter))
    }
    if (elements.sort) elements.sort.value = sort
    for (const button of elements.layouts) {
      button.setAttribute('aria-pressed', String(button.dataset.extensionLayout === layout))
    }
    elements.list.dataset.layout = layout
    const shown = browseExtensionDirectory(directory.entries, { filter, sort })
    const shownIds = new Set(shown.map((entry) => entry.id))
    for (const entry of shown) {
      const element = byId.get(entry.id)
      if (element) elements.list.append(element)
    }
    for (const [id, element] of byId) element.hidden = !shownIds.has(id)
    showListState(elements, {
      total: directory.entries.length,
      shown: shown.length,
      filter,
      status,
    })
  }

  const replaceEntries = (next: ExtensionDirectory) => {
    directory = next
    byId.clear()
    const made: HTMLElement[] = []
    for (const entry of next.entries) {
      const element = entryElement(elements.template, extensionEntryView(entry))
      if (!element) continue
      byId.set(entry.id, element)
      made.push(element)
    }
    elements.list.replaceChildren(...made)
    addCopyButtons(elements.list, environment.clipboard)
  }

  for (const chip of elements.filters) {
    chip.addEventListener('click', () => {
      const value = chip.dataset.extensionFilter
      const next = extensionDirectoryFilters(directory.entries).find((each) => each === value)
      if (next === undefined) return
      filter = next
      render()
    })
  }
  elements.sort?.addEventListener('change', () => {
    const value = elements.sort?.value
    if (isExtensionDirectorySort(value)) sort = value
    render()
  })
  for (const button of elements.layouts) {
    button.addEventListener('click', () => {
      const value = button.dataset.extensionLayout
      if (!isExtensionDirectoryLayout(value)) return
      layout = value
      storeExtensionsLayout(environment.storage, layout)
      render()
    })
  }

  addCopyButtons(elements.list, environment.clipboard)
  closeInstallPanelsOnLeave(root, elements.list)
  render()

  const fetchList = environment.fetch
  const answered = fetchList ? fetchExtensionDirectory(fetchList) : Promise.resolve(null)
  const refreshed = answered.then((next) => {
    if (next === null) {
      if (status !== 'pending') return
      status = 'unavailable'
      render()
      return
    }
    const changed = !sameExtensionDirectory(next, directory)
    if (changed) replaceEntries(next)
    if (!changed && status === 'ready') return
    status = 'ready'
    render()
  })
  const controller: ExtensionsPageController = { refreshed }
  return controller
}

/** What the page's script passes in a real browser. */
export function browserExtensionsPageEnvironment() {
  let storage: Storage | undefined
  try {
    storage = globalThis.localStorage
  } catch {
    storage = undefined
  }
  const environment: ExtensionsPageEnvironment = {
    fetch: (input, init) => globalThis.fetch(input, init),
    ...(storage === undefined ? {} : { storage }),
    ...(globalThis.navigator?.clipboard === undefined
      ? {}
      : { clipboard: globalThis.navigator.clipboard }),
  }
  return environment
}
