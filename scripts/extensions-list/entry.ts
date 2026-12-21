/**
 * What every listed candidate shares, wherever it was found: its manifest, checked by the SDK's
 * own validation, and the list entry built from it.
 */
import {
  type ExtensionDirectoryEntry,
  EXTENSIONS_DIRECTORY_LIMITS as LIMITS,
  extensionDirectoryCategory,
} from '../../src/shared/extensions-directory/contract'
import { withoutUnsafeCharacters } from '../../src/shared/extensions-directory/validation'
import type { OpenWaggleExtensionManifest } from '@openwaggle/extension-sdk'
import { validateExtensionManifest } from '@openwaggle/extension-sdk/validation'
import { parseJson, SkippedCandidate } from './job'

/** An entry the job may list, with what the block list and de-duplication compare. */
export interface ListedCandidate {
  readonly entry: ExtensionDirectoryEntry
  /** The repository root, `https://<host>/<path>`. */
  readonly repositoryRoot: string
}

/** The manifest file at the top of a package or repository. */
export const MANIFEST_FILE = 'openwaggle.extension.json'
/** A manifest is a few kilobytes; anything near this is not one. */
export const MAX_MANIFEST_BYTES = 1024 * 1024
const SHOWN_ISSUES = 3

/** The manifest in `text`, or a skip that says what is wrong with it. */
export function listedManifest(text: string) {
  const parsed = parseJson(text)
  if (parsed === undefined) throw new SkippedCandidate(`${MANIFEST_FILE} is not JSON`)
  const validation = validateExtensionManifest(parsed)
  if (!validation.success) {
    const issues = validation.issues
      .slice(0, SHOWN_ISSUES)
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join('; ')
    const more = validation.issues.length > SHOWN_ISSUES ? '; …' : ''
    throw new SkippedCandidate(`${MANIFEST_FILE} is invalid (${issues}${more})`)
  }
  return validation.value
}

/**
 * Author-written `value` safe to show (no control or bidirectional characters), cut to `limit`
 * characters with an ellipsis when it was longer.
 */
function clipped(value: string, limit: number) {
  const trimmed = withoutUnsafeCharacters(value).trim()
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit - 1)}…`
}

/** An ISO 8601 UTC time, or a skip when the registry gave none. */
export function isoInstant(value: string | undefined, what: string) {
  const time = value === undefined ? Number.NaN : Date.parse(value)
  if (Number.isNaN(time)) throw new SkippedCandidate(`has no ${what} time`)
  return new Date(time).toISOString()
}

/** What the entry takes from outside the manifest. */
export type EntryFacts = Omit<
  ExtensionDirectoryEntry,
  'id' | 'name' | 'description' | 'category' | 'author'
> & {
  readonly author: string
  /** The npm or GitHub description, used when the manifest has none. */
  readonly fallbackDescription: string | null
}

/** The list entry of a valid manifest and the facts its registry or host gave. */
export function directoryEntry(manifest: OpenWaggleExtensionManifest, facts: EntryFacts) {
  const { fallbackDescription, author, ...rest } = facts
  const description = manifest.description ?? fallbackDescription
  const entry: ExtensionDirectoryEntry = {
    id: manifest.id,
    name: clipped(manifest.name, LIMITS.MAX_NAME_LENGTH),
    description:
      description === null || withoutUnsafeCharacters(description).trim() === ''
        ? null
        : clipped(description, LIMITS.MAX_DESCRIPTION_LENGTH),
    author: clipped(author, LIMITS.MAX_AUTHOR_LENGTH),
    category: extensionDirectoryCategory(manifest.category),
    ...rest,
  }
  return entry
}
