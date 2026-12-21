/**
 * Validation of the extension list (./contract.ts). The endpoint refuses a list that fails it, and
 * the app falls back to its cached or shipped copy, so a bad publish never reaches Browse.
 * Dependency-free and alias-free, like the contract.
 */
import {
  EXTENSION_CATEGORIES,
  EXTENSION_DIRECTORY_LABELS,
  type ExtensionDirectory,
  type ExtensionDirectoryCategory,
  type ExtensionDirectoryEntry,
  type ExtensionDirectoryLabel,
  type ExtensionDirectorySource,
  EXTENSIONS_DIRECTORY_FORMAT_VERSION,
  EXTENSIONS_DIRECTORY_LIMITS as LIMITS,
} from './contract'

export type ExtensionDirectoryValidation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: string }

/** Every field name the list format has; `fieldsOf` refuses any other. */
type FieldName =
  | keyof ExtensionDirectory
  | keyof ExtensionDirectoryEntry
  | 'kind'
  | 'packageName'
  | 'url'
/** An object read from the list, before each field is checked. */
type Fields = Readonly<Partial<Record<FieldName, unknown>>>

const ENTRY_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'description',
  'author',
  'category',
  'version',
  'source',
  'repository',
  'stars',
  'monthlyDownloads',
  'updatedAt',
  'publishedAt',
  'label',
])
const DIRECTORY_KEYS: ReadonlySet<string> = new Set(['formatVersion', 'generatedAt', 'entries'])
/** An extension id: what the manifest's id rule and npm names allow, lowercase. */
const ID_PATTERN = /^[a-z0-9@][a-z0-9._/@-]*$/u
const NPM_NAME_PATTERN = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*$/u
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['https:', 'http:'])
const GIT_PROTOCOLS: ReadonlySet<string> = new Set(['https:', 'http:', 'git:', 'ssh:'])
/**
 * The characters a git source URL may hold: letters, digits and the URL punctuation a clone
 * address needs. No quote, space, `$`, backtick or `;`, so a printed install command cannot
 * become another shell command.
 */
const GIT_URL_PATTERN = /^[A-Za-z0-9._~:/@%+-]+$/u
/** Line and paragraph breaks and tabs, which a one-line name or description shows as a space. */
const BREAKS = /[\t\n\r\u2028\u2029]+/gu
/**
 * Control characters and the bidirectional overrides, embeddings, isolates and marks, which can
 * make shown text read differently from what it is (CVE-2021-42574, "Trojan Source").
 */
const UNSAFE_CHARACTERS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu

/**
 * Text an author wrote, safe to show on one line: breaks become spaces, and control and
 * bidirectional formatting characters are removed. The list job and the validation both apply it.
 */
export function withoutUnsafeCharacters(value: string) {
  return value.replace(BREAKS, ' ').replace(UNSAFE_CHARACTERS, '')
}

class InvalidDirectory extends Error {
  readonly field: string
  readonly reason: string

  constructor(field: string, reason: string) {
    super(`${field}: ${reason}`)
    this.field = field
    this.reason = reason
  }
}

function isPlainObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldsOf(value: unknown, field: string, keys: ReadonlySet<string>) {
  if (!isPlainObject(value)) throw new InvalidDirectory(field, 'must be an object')
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) throw new InvalidDirectory(`${field}.${key}`, 'is not a known field')
  }
  return value
}

function text(value: unknown, field: string, maxLength: number) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InvalidDirectory(field, 'must be a non-empty string')
  }
  if (value.length > maxLength) throw new InvalidDirectory(field, `is over ${maxLength} characters`)
  return value
}

/** Author-written text, with {@link withoutUnsafeCharacters} applied before it is checked. */
function shownText(value: unknown, field: string, maxLength: number) {
  return text(typeof value === 'string' ? withoutUnsafeCharacters(value) : value, field, maxLength)
}

function count(value: unknown, field: string) {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new InvalidDirectory(field, 'must be a whole number of zero or more, or null')
  }
  return value
}

function instant(value: unknown, field: string) {
  const given = text(value, field, LIMITS.MAX_VERSION_LENGTH)
  if (!ISO_INSTANT_PATTERN.test(given) || Number.isNaN(Date.parse(given))) {
    throw new InvalidDirectory(field, 'must be an ISO 8601 UTC time')
  }
  return given
}

function url(value: unknown, field: string, protocols: ReadonlySet<string>) {
  const given = text(value, field, LIMITS.MAX_URL_LENGTH)
  let parsed: URL
  try {
    parsed = new URL(given)
  } catch {
    throw new InvalidDirectory(field, 'must be a URL')
  }
  if (!protocols.has(parsed.protocol)) {
    throw new InvalidDirectory(field, `may not use ${parsed.protocol}`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new InvalidDirectory(field, 'may not carry credentials')
  }
  return given
}

function category(value: unknown, field: string) {
  const known: ExtensionDirectoryCategory | undefined =
    value === 'other' ? 'other' : EXTENSION_CATEGORIES.find((each) => each === value)
  if (known === undefined) throw new InvalidDirectory(field, 'is not a listed category')
  return known
}

function label(value: unknown, field: string) {
  if (value === null) return null
  const known: ExtensionDirectoryLabel | undefined = EXTENSION_DIRECTORY_LABELS.find(
    (each) => each === value,
  )
  if (known === undefined) throw new InvalidDirectory(field, 'is not a known label')
  return known
}

function source(value: unknown, field: string) {
  if (!isPlainObject(value)) throw new InvalidDirectory(field, 'must be an object')
  if (value.kind === 'npm') {
    const fields = fieldsOf(value, field, new Set(['kind', 'packageName']))
    const packageName = text(fields.packageName, `${field}.packageName`, LIMITS.MAX_ID_LENGTH)
    if (!NPM_NAME_PATTERN.test(packageName)) {
      throw new InvalidDirectory(`${field}.packageName`, 'is not an npm package name')
    }
    const npm: ExtensionDirectorySource = { kind: 'npm', packageName }
    return npm
  }
  if (value.kind === 'git') {
    const fields = fieldsOf(value, field, new Set(['kind', 'url']))
    const gitUrl = url(fields.url, `${field}.url`, GIT_PROTOCOLS)
    if (!GIT_URL_PATTERN.test(gitUrl)) {
      throw new InvalidDirectory(`${field}.url`, 'may hold only URL-safe characters')
    }
    const git: ExtensionDirectorySource = { kind: 'git', url: gitUrl }
    return git
  }
  throw new InvalidDirectory(`${field}.kind`, 'must be npm or git')
}

function entry(value: unknown, field: string) {
  const fields = fieldsOf(value, field, ENTRY_KEYS)
  const id = text(fields.id, `${field}.id`, LIMITS.MAX_ID_LENGTH)
  if (!ID_PATTERN.test(id)) throw new InvalidDirectory(`${field}.id`, 'is not an extension id')
  const parsed: ExtensionDirectoryEntry = {
    id,
    name: shownText(fields.name, `${field}.name`, LIMITS.MAX_NAME_LENGTH),
    description:
      fields.description === null
        ? null
        : shownText(fields.description, `${field}.description`, LIMITS.MAX_DESCRIPTION_LENGTH),
    author: shownText(fields.author, `${field}.author`, LIMITS.MAX_AUTHOR_LENGTH),
    category: category(fields.category, `${field}.category`),
    version: text(fields.version, `${field}.version`, LIMITS.MAX_VERSION_LENGTH),
    source: source(fields.source, `${field}.source`),
    repository: url(fields.repository, `${field}.repository`, WEB_PROTOCOLS),
    stars: count(fields.stars, `${field}.stars`),
    monthlyDownloads: count(fields.monthlyDownloads, `${field}.monthlyDownloads`),
    updatedAt: instant(fields.updatedAt, `${field}.updatedAt`),
    publishedAt: instant(fields.publishedAt, `${field}.publishedAt`),
    label: label(fields.label, `${field}.label`),
  }
  return parsed
}

function directory(value: unknown) {
  const fields = fieldsOf(value, 'list', DIRECTORY_KEYS)
  if (fields.formatVersion !== EXTENSIONS_DIRECTORY_FORMAT_VERSION) {
    throw new InvalidDirectory(
      'formatVersion',
      `must be ${String(EXTENSIONS_DIRECTORY_FORMAT_VERSION)}`,
    )
  }
  if (!Array.isArray(fields.entries)) throw new InvalidDirectory('entries', 'must be a list')
  if (fields.entries.length > LIMITS.MAX_ENTRIES) {
    throw new InvalidDirectory('entries', `has more than ${LIMITS.MAX_ENTRIES} entries`)
  }
  const entries = fields.entries.map((each: unknown, index) => entry(each, `entries[${index}]`))
  const ids = new Set<string>()
  for (const [index, each] of entries.entries()) {
    if (ids.has(each.id)) throw new InvalidDirectory(`entries[${index}].id`, 'is listed twice')
    ids.add(each.id)
  }
  const parsed: ExtensionDirectory = {
    formatVersion: EXTENSIONS_DIRECTORY_FORMAT_VERSION,
    generatedAt: instant(fields.generatedAt, 'generatedAt'),
    entries,
  }
  return parsed
}

/** Checks a decoded list: every field known and well formed, and each id listed once. */
export function validateExtensionDirectory(value: unknown) {
  try {
    const valid: ExtensionDirectoryValidation<ExtensionDirectory> = {
      ok: true,
      value: directory(value),
    }
    return valid
  } catch (error) {
    if (!(error instanceof InvalidDirectory)) throw error
    const invalid: ExtensionDirectoryValidation<ExtensionDirectory> = {
      ok: false,
      field: error.field,
      reason: error.reason,
    }
    return invalid
  }
}

/** Parses and checks the list's JSON text. */
export function parseExtensionDirectory(textValue: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(textValue)
  } catch {
    const invalid: ExtensionDirectoryValidation<ExtensionDirectory> = {
      ok: false,
      field: 'list',
      reason: 'is not valid JSON',
    }
    return invalid
  }
  return validateExtensionDirectory(parsed)
}
