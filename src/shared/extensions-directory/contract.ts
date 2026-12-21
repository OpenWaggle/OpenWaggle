/**
 * The extension list (`extensions.json`, issue #671, ADR 0094): what the scheduled list job
 * publishes, openwaggle.ai serves at {@link EXTENSIONS_DIRECTORY_URL}, the app's Browse view and
 * the website's extensions page read, and each release ships as an offline copy. Shared by the
 * app, the list job, the endpoint and the website, so it stays dependency-free and alias-free.
 */

/** The format of the published list. A change that older apps cannot read takes a new number. */
export const EXTENSIONS_DIRECTORY_FORMAT_VERSION = 1 as const

/** Where the app and the website read the published list. */
export const EXTENSIONS_DIRECTORY_URL = 'https://openwaggle.ai/api/v1/extensions'

/** The website path of the same list, relative to its origin. */
export const EXTENSIONS_DIRECTORY_PATH = '/api/v1/extensions'

/**
 * The copy each release ships, relative to the repository root. The release build refreshes it
 * from {@link EXTENSIONS_DIRECTORY_URL} before packaging (`bun run extensions:snapshot`).
 */
export const EXTENSIONS_DIRECTORY_SNAPSHOT_PATH = 'build/extensions-directory.json'

/** The npm keyword and GitHub topic an author adds to be listed. */
export const EXTENSIONS_DIRECTORY_LISTING_TAG = 'openwaggle-extension'

/** Where Pi packages are listed; OpenWaggle's list holds only OpenWaggle extensions. */
export const PI_PACKAGES_URL = 'https://pi.dev/packages'

/** The manifest's `category` values, in the order Browse shows their chips. */
export const EXTENSION_CATEGORIES = [
  'memory',
  'workflow',
  'usage',
  'providers',
  'devops',
  'preview-and-files',
  'agent-setup',
  'themes',
] as const

export type ExtensionCategory = (typeof EXTENSION_CATEGORIES)[number]

/** A listed category: a known one, or `other` for an unknown or missing manifest category. */
export type ExtensionDirectoryCategory = ExtensionCategory | 'other'

export const EXTENSION_CATEGORY_LABELS: Readonly<Record<ExtensionDirectoryCategory, string>> = {
  memory: 'Memory',
  workflow: 'Workflow',
  usage: 'Usage',
  providers: 'Providers',
  devops: 'DevOps',
  'preview-and-files': 'Preview & files',
  'agent-setup': 'Agent setup',
  themes: 'Themes',
  other: 'Other',
}

/**
 * The facts a label states, never a review (decision Q39):
 * - `by-openwaggle`: an npm package in the `@openwaggle/` scope, which only OpenWaggle can publish
 *   to, with or without provenance (decision Q43), or a GitHub repository the OpenWaggle
 *   organisation owns.
 * - `verified-publisher`: npm provenance whose source repository is the public repository the
 *   entry lists.
 */
export const EXTENSION_DIRECTORY_LABELS = ['by-openwaggle', 'verified-publisher'] as const

export type ExtensionDirectoryLabel = (typeof EXTENSION_DIRECTORY_LABELS)[number]

export const EXTENSION_DIRECTORY_LABEL_TEXT: Readonly<
  Record<ExtensionDirectoryLabel, { readonly text: string; readonly description: string }>
> = {
  'by-openwaggle': {
    text: 'By OpenWaggle',
    description: 'Published by OpenWaggle.',
  },
  'verified-publisher': {
    text: 'Verified publisher',
    description: 'Built from its public repository, proved by npm provenance. Not a code review.',
  },
}

/** Where a listed extension installs from. npm is preferred when it is published in both. */
export type ExtensionDirectorySource =
  | { readonly kind: 'npm'; readonly packageName: string }
  | {
      readonly kind: 'git'
      /** The clone URL, without a ref: the default branch is installed and updated. */
      readonly url: string
    }

export interface ExtensionDirectoryEntry {
  /** The manifest `id`; one entry per id. */
  readonly id: string
  /** The manifest `name`. */
  readonly name: string
  /** The manifest `description`, else the npm or GitHub description. */
  readonly description: string | null
  /** The npm publisher, or the GitHub repository owner. */
  readonly author: string
  readonly category: ExtensionDirectoryCategory
  /** The version the list job read: the npm `latest`, or the manifest on the default branch. */
  readonly version: string
  readonly source: ExtensionDirectorySource
  /** The browsable https address of the repository the extension lives in. */
  readonly repository: string
  /** GitHub stars; null when the repository is not on GitHub. */
  readonly stars: number | null
  /** npm downloads over the last 30 days; null for an extension only on git. */
  readonly monthlyDownloads: number | null
  /** The last publication or push, ISO 8601. */
  readonly updatedAt: string
  /** The first publication, ISO 8601. */
  readonly publishedAt: string
  readonly label: ExtensionDirectoryLabel | null
}

export interface ExtensionDirectory {
  readonly formatVersion: typeof EXTENSIONS_DIRECTORY_FORMAT_VERSION
  /** When the list job built it, ISO 8601. */
  readonly generatedAt: string
  readonly entries: readonly ExtensionDirectoryEntry[]
}

/** Upper bounds the endpoint and the app enforce on a list. */
export const EXTENSIONS_DIRECTORY_LIMITS = {
  MAX_BYTES: 4 * 1024 * 1024,
  MAX_ENTRIES: 5_000,
  MAX_ID_LENGTH: 214,
  MAX_NAME_LENGTH: 120,
  MAX_DESCRIPTION_LENGTH: 2_000,
  MAX_AUTHOR_LENGTH: 214,
  MAX_VERSION_LENGTH: 256,
  MAX_URL_LENGTH: 2_048,
} as const

/** The listed category of a manifest `category`: a known value, else `other`. */
export function extensionDirectoryCategory(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const category: ExtensionDirectoryCategory =
    EXTENSION_CATEGORIES.find((known) => known === normalized) ?? 'other'
  return category
}

/** What the install box and `extensions:install` are given to install an entry. */
export function extensionDirectoryInstallSource(source: ExtensionDirectorySource) {
  return source.kind === 'npm' ? `npm:${source.packageName}` : source.url
}
