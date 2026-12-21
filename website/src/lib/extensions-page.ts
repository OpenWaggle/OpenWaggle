// The website's extensions page (issue #671, ADR 0094): the list it is built from, what each entry
// shows, and the browser's refresh from the same origin. The list's format, categories, labels,
// sorts and counts come from src/shared/extensions-directory, the copy the app's Browse view uses.
import {
  EXTENSION_CATEGORY_LABELS,
  EXTENSION_DIRECTORY_LABEL_TEXT,
  type ExtensionDirectory,
  type ExtensionDirectoryEntry,
  type ExtensionDirectorySource,
  extensionDirectoryInstallSource,
  EXTENSIONS_DIRECTORY_PATH,
  EXTENSIONS_DIRECTORY_SNAPSHOT_PATH,
} from '../../../src/shared/extensions-directory/contract'
import {
  DEFAULT_EXTENSION_DIRECTORY_SORT,
  type ExtensionDirectoryLayout,
  describeExtensionDirectoryPopularity,
  formatExtensionDirectoryCount,
  isExtensionDirectoryLayout,
} from '../../../src/shared/extensions-directory/browse'
import { parseExtensionDirectory } from '../../../src/shared/extensions-directory/validation'

/** The docs page that tells an author how to get an extension listed. */
export const LIST_YOUR_EXTENSION_DOCS_PATH = '/docs/extending/list-your-extension/'

/**
 * Builds the page from another list file instead of the shipped copy, for local previews with
 * fixture entries. A relative path is read from the repository root.
 */
export const EXTENSIONS_LIST_FILE_ENV = 'OPENWAGGLE_EXTENSIONS_LIST_FILE'

/** Where the browser remembers the list or grid layout. */
export const EXTENSIONS_LAYOUT_STORAGE_KEY = 'openwaggle.website.extensions.layout'

export const DEFAULT_EXTENSIONS_LAYOUT: ExtensionDirectoryLayout = 'list'

/** How long the browser waits for the same-origin list before it keeps the built one. */
export const EXTENSIONS_REFRESH_TIMEOUT_MS = 10_000

export { DEFAULT_EXTENSION_DIRECTORY_SORT }

interface ListFileSystem {
  readFile(filePath: string, encoding: 'utf8'): Promise<string>
}

interface ListPaths {
  isAbsolute(pathValue: string): boolean
  join(...paths: string[]): string
}

/** The list file the build reads: the override when it is set, else the shipped copy. */
export function builtExtensionListFile(
  repositoryRoot: string,
  override: string | undefined,
  paths: ListPaths,
) {
  const file = override?.trim() || EXTENSIONS_DIRECTORY_SNAPSHOT_PATH
  return paths.isAbsolute(file) ? file : paths.join(repositoryRoot, file)
}

/**
 * Reads and checks the list the page is built from. A list that fails the check fails the build,
 * so a broken copy never reaches the site.
 */
export async function loadBuiltExtensionDirectory(filePath: string, fs: ListFileSystem) {
  const parsed = parseExtensionDirectory(await fs.readFile(filePath, 'utf8'))
  if (!parsed.ok) {
    throw new Error(`The extension list ${filePath} is not valid: ${parsed.field} ${parsed.reason}`)
  }
  return parsed.value
}

const GITHUB_HOST = 'github.com'

function hostOf(address: string) {
  try {
    return new URL(address).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** `npm`, `GitHub` for a repository on github.com, else `git`. */
export function extensionSourceLabel(source: ExtensionDirectorySource) {
  if (source.kind === 'npm') return 'npm'
  return hostOf(source.url) === GITHUB_HOST ? 'GitHub' : 'git'
}

/** `owner/repo` for a repository on a forge, else the host and path. */
export function extensionRepositoryLabel(repository: string) {
  let parsed: URL
  try {
    parsed = new URL(repository)
  } catch {
    return repository
  }
  const path = parsed.pathname.replace(/^\/+|\/+$/gu, '').replace(/\.git$/u, '')
  if (path === '') return parsed.host
  return hostOf(repository) === GITHUB_HOST ? path : `${parsed.host}/${path}`
}

/** Everything an entry shows, as text, in one place for the built page and the browser. */
export interface ExtensionEntryView {
  readonly id: string
  readonly name: string
  readonly initial: string
  readonly description: string | null
  readonly author: string
  readonly category: string
  readonly version: string
  readonly source: string
  readonly stars: string | null
  readonly downloads: string | null
  readonly popularity: string
  readonly repository: string
  readonly repositoryLabel: string
  readonly label: string | null
  readonly labelKind: string | null
  readonly labelDescription: string | null
  readonly installSource: string
  readonly installCommand: string
}

export function extensionEntryView(entry: ExtensionDirectoryEntry) {
  const label = entry.label === null ? null : EXTENSION_DIRECTORY_LABEL_TEXT[entry.label]
  const installSource = extensionDirectoryInstallSource(entry.source)
  const view: ExtensionEntryView = {
    id: entry.id,
    name: entry.name,
    initial: entry.name.trim().charAt(0).toUpperCase(),
    description: entry.description,
    author: entry.author,
    category: EXTENSION_CATEGORY_LABELS[entry.category],
    version: `v${entry.version.replace(/^v/u, '')}`,
    source: extensionSourceLabel(entry.source),
    stars: entry.stars === null ? null : formatExtensionDirectoryCount(entry.stars),
    downloads:
      entry.monthlyDownloads === null
        ? null
        : `${formatExtensionDirectoryCount(entry.monthlyDownloads)}/mo`,
    popularity: describeExtensionDirectoryPopularity(entry),
    repository: entry.repository,
    repositoryLabel: extensionRepositoryLabel(entry.repository),
    label: label?.text ?? null,
    labelKind: entry.label,
    labelDescription: label?.description ?? null,
    installSource,
    installCommand: `openwaggle extensions install ${installSource}`,
  }
  return view
}

/** The list as JSON for the page's data block, with `<` escaped so no entry can close the tag. */
export function extensionDirectoryDataBlock(directory: ExtensionDirectory) {
  return JSON.stringify(directory).replaceAll('<', '\\u003c')
}

/** Reads the page's data block back. Null when it is missing or not a valid list. */
export function readExtensionDirectoryDataBlock(text: string | null | undefined) {
  if (text === null || text === undefined || text.trim() === '') return null
  const parsed = parseExtensionDirectory(text)
  return parsed.ok ? parsed.value : null
}

type FetchList = (input: string, init: RequestInit) => Promise<Response>

/**
 * Fetches the same-origin list and checks it. Null on any failure (network, status, timeout, JSON
 * or the list check), so the page keeps the list it was built with.
 */
export async function fetchExtensionDirectory(
  fetchList: FetchList,
  options: { readonly path?: string; readonly timeoutMs?: number } = {},
) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, options.timeoutMs ?? EXTENSIONS_REFRESH_TIMEOUT_MS)
  try {
    const response = await fetchList(options.path ?? EXTENSIONS_DIRECTORY_PATH, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) return null
    const parsed = parseExtensionDirectory(await response.text())
    return parsed.ok ? parsed.value : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Whether two lists show the same thing, so a refresh with nothing new changes no element. */
export function sameExtensionDirectory(left: ExtensionDirectory, right: ExtensionDirectory) {
  return JSON.stringify(left.entries) === JSON.stringify(right.entries)
}

type LayoutStorage = Pick<Storage, 'getItem' | 'setItem'>

/** The remembered layout; the default when none is stored or storage is blocked. */
export function readStoredExtensionsLayout(storage: LayoutStorage | undefined) {
  const stored = readStoredValue(storage)
  const layout: ExtensionDirectoryLayout = isExtensionDirectoryLayout(stored)
    ? stored
    : DEFAULT_EXTENSIONS_LAYOUT
  return layout
}

function readStoredValue(storage: LayoutStorage | undefined) {
  try {
    return storage?.getItem(EXTENSIONS_LAYOUT_STORAGE_KEY) ?? null
  } catch {
    // Blocked storage throws on read; the page then starts in the default layout.
    return null
  }
}

/** Remembers the layout; a browser that blocks storage just forgets it. */
export function storeExtensionsLayout(
  storage: LayoutStorage | undefined,
  layout: ExtensionDirectoryLayout,
) {
  try {
    storage?.setItem(EXTENSIONS_LAYOUT_STORAGE_KEY, layout)
  } catch {
    // Private windows and blocked storage throw; the layout then lasts until the page closes.
  }
}

/** `9 extensions`, `1 extension`. */
export function extensionCountText(count: number) {
  return `${count} ${count === 1 ? 'extension' : 'extensions'}`
}
