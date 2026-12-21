// The website's extensions page (issue #671, ADR 0094): the list it is built from, what each entry
// shows, and the browser's refresh from the same origin. The list's format, categories, labels,
// sorts and counts come from src/shared/extensions-directory, the copy the app's Browse view uses.
import {
  EXTENSION_CATEGORY_LABELS,
  EXTENSION_DIRECTORY_LABEL_TEXT,
  type ExtensionDirectory,
  type ExtensionDirectoryEntry,
  extensionDirectoryInstallSource,
  EXTENSIONS_DIRECTORY_PATH,
  EXTENSIONS_DIRECTORY_SNAPSHOT_PATH,
  EXTENSIONS_DIRECTORY_URL,
} from '../../../src/shared/extensions-directory/contract'
import {
  DEFAULT_EXTENSION_DIRECTORY_SORT,
  type ExtensionDirectoryLayout,
  describeExtensionDirectoryPopularity,
  extensionDirectorySourceLabel,
  formatExtensionDirectoryCount,
  isExtensionDirectoryLayout,
} from '../../../src/shared/extensions-directory/browse'
import { extensionReportUrl } from '../../../src/shared/extensions-directory/report'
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

/** How long the website build waits for the published list before it uses the committed copy. */
export const EXTENSIONS_BUILD_FETCH_TIMEOUT_MS = 5_000

/**
 * Where the built page's list came from: the published list, or a file (the committed copy, an
 * empty seed until a release refreshes it, or a preview's file).
 */
export type BuiltExtensionDirectoryOrigin = 'published' | 'file'

export interface BuiltExtensionDirectory {
  readonly directory: ExtensionDirectory
  readonly origin: BuiltExtensionDirectoryOrigin
}

/**
 * The list the page is built from: the file {@link EXTENSIONS_LIST_FILE_ENV} names, for a
 * preview; else the list published at openwaggle.ai, so the built HTML lists every entry; else,
 * when it cannot be read in time, the committed copy. The browser refreshes it either way.
 */
export async function loadExtensionDirectoryForBuild(input: {
  readonly repositoryRoot: string
  readonly override: string | undefined
  readonly paths: ListPaths
  readonly fs: ListFileSystem
  readonly fetch: FetchList
  readonly log: (line: string) => void
}) {
  if (input.override === undefined || input.override.trim() === '') {
    const published = await fetchExtensionDirectory(input.fetch, {
      path: EXTENSIONS_DIRECTORY_URL,
      timeoutMs: EXTENSIONS_BUILD_FETCH_TIMEOUT_MS,
    })
    if (published !== null) {
      const built: BuiltExtensionDirectory = { directory: published, origin: 'published' }
      return built
    }
    input.log(
      `${EXTENSIONS_DIRECTORY_URL} could not be read; /extensions/ is built from ${EXTENSIONS_DIRECTORY_SNAPSHOT_PATH}.`,
    )
  }
  const file = builtExtensionListFile(input.repositoryRoot, input.override, input.paths)
  const built: BuiltExtensionDirectory = {
    directory: await loadBuiltExtensionDirectory(file, input.fs),
    origin: 'file',
  }
  return built
}

/**
 * Whether the built page waits for the browser's refresh instead of saying nothing is listed: its
 * list is an empty file, which says nothing about what is published.
 */
export function extensionListPending(origin: BuiltExtensionDirectoryOrigin, entryCount: number) {
  return origin === 'file' && entryCount === 0
}

const GITHUB_HOST = 'github.com'

function hostOf(address: string) {
  try {
    return new URL(address).hostname.toLowerCase()
  } catch {
    return ''
  }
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
  /** The GitHub issue form for reporting the entry, filled in with its facts. */
  readonly reportUrl: string
  readonly reportLabel: string
}

/**
 * Characters a shell word may hold unquoted: none splits, globs, expands or ends the command. `~`
 * expands only at the start of a word, and an install source starts with `npm:` or a URL scheme.
 */
const SHELL_SAFE_WORD = /^[\w@%+=:,./~-]+$/u

/**
 * `value` as one shell word, so a pasted install command runs nothing but the install, whatever a
 * source holds: as it is when every character is plain, else single-quoted.
 */
export function shellQuoted(value: string) {
  return SHELL_SAFE_WORD.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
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
    source: extensionDirectorySourceLabel(entry.source),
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
    installCommand: `openwaggle extensions install ${shellQuoted(installSource)}`,
    reportUrl: extensionReportUrl(entry),
    reportLabel: `Report ${entry.name}`,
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
