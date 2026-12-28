/**
 * Conversation file link parsing and inline code path detection.
 * Adapted from T3 Code's `fileLinks.ts` and `markdownLinks.ts`.
 */
import {
  COUNTRY_HOSTNAME_TLDS,
  EXTENSIONLESS_FILE_NAMES,
  GENERIC_HOSTNAME_TLDS,
  POSIX_FILE_ROOT_PREFIXES,
} from './markdown-file-link-constants'

const POSITION_SUFFIX_CAPTURE_PATTERN = /:(\d+)(?::(\d+)|-(\d+))?$/u
const POSITION_HASH_PATTERN = /^#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/iu
const POSITION_SUFFIX_PATTERN = /:\d+(?::\d+|-\d+)?$/u
const INLINE_CODE_POSITION_PATTERN = /(?::\d+(?::\d+|-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/iu

const WINDOWS_DRIVE_PATH_PATTERN = /^[A-Za-z]:[\\/]/u
const SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN = /^\/([A-Za-z]:[\\/])/u
const EXTERNAL_SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/u
const POSITION_ONLY_PATTERN = /^\d+(?::\d+|-\d+)?$/u
const RELATIVE_PATH_PREFIX_PATTERN = /^(?:~\/|\.{1,2}\/)/u
const ESCAPED_CURRENCY_PATTERN = /^~?\\\$\d/u
const ROOT_ONLY_PATH_PATTERN = /^(?:~\/|\.{1,2}\/|\/|[A-Za-z]:[\\/]|\\\\)$/u
const ELIDED_PATH_SEGMENT_PATTERN = /(?:^|[\\/])(?:\.{3,}|…)(?:[\\/]|$)/u
const PATH_SEPARATOR_PATTERN = /[\\/]/u
const FILE_EXTENSION_PATTERN = /\.[A-Za-z0-9_-]+$/u
const ANY_FILE_EXTENSION_PATTERN = /\.[^./\\]+$/u
const VERSION_SUFFIX_PATTERN = /\d\.\d[^.]*$/u
const NUMERIC_DOTTED_PATTERN = /^\d+(?:\.\d+)+$/u
const INLINE_CODE_WHITESPACE_PATTERN = /\s/u
const STRAY_INVISIBLE_PREFIX_PATTERN =
  /^[\u200B-\u200D\u2060\uFEFF]+(?=\/(?![\\/])|[A-Za-z]:[\\/])/u

const PARAM_MATCHER_ATOM = String.raw`(?:\[[\p{L}\p{M}\p{N}._-]+=[\p{L}\p{N}_]+\]|(?<!\$)\{-?\$[\p{L}\p{M}\p{N}_]*\})`
const DOTFILE_NAME = String.raw`\.[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*`
const DOTFILE_NAME_PATTERN = new RegExp(`^${DOTFILE_NAME}$`, 'u')
const RELATIVE_PATH_NAME = String.raw`(?:[\p{L}\p{M}\p{N}._$+@()[\]&',!#%?-]|${PARAM_MATCHER_ATOM})+(?: +(?:[\p{L}\p{M}\p{N}._$+@()[\]&',!#%?-]|${PARAM_MATCHER_ATOM})+)*`
const RELATIVE_FILE_PATH_PATTERN = new RegExp(
  String.raw`^(?:${RELATIVE_PATH_NAME}\/)+(?:${RELATIVE_PATH_NAME}(?::\d+(?::\d+|-\d+)?)?)?$`,
  'u',
)
const RELATIVE_FILE_NAME_WORD = String.raw`(?:[\p{L}\p{M}\p{N}._$+()[\]&',!#%?-]|${PARAM_MATCHER_ATOM})+`
const RELATIVE_FILE_NAME_PATTERN = new RegExp(
  String.raw`^${RELATIVE_FILE_NAME_WORD}(?: +${RELATIVE_FILE_NAME_WORD})*\.[\p{L}\p{M}\p{N}_-]+(?::\d+(?::\d+|-\d+)?)?$`,
  'u',
)

const MIN_HOSTNAME_LABELS = 2
const LINE_CAPTURE_INDEX = 1
const COLUMN_CAPTURE_INDEX = 2
const END_LINE_CAPTURE_INDEX = 3
const SCHEME_REST_CAPTURE_INDEX = 2
const DECIMAL_RADIX = 10

export interface ParsedFileLink {
  readonly path: string
  readonly line?: number
  readonly column?: number
  readonly endLine?: number
  readonly isDirectory?: boolean
}

function isExtensionlessFileName(name: string) {
  return EXTENSIONLESS_FILE_NAMES.some((entry) => entry === name)
}

function hasExtensionOrIsDotfile(basename: string) {
  return FILE_EXTENSION_PATTERN.test(basename) || DOTFILE_NAME_PATTERN.test(basename)
}

export function isWindowsAbsolutePath(path: string) {
  return WINDOWS_DRIVE_PATH_PATTERN.test(path) || path.startsWith('\\\\')
}

function stripSlashPrefixedWindowsDrive(path: string) {
  return path.replace(SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN, '$1')
}

function safeDecodeURIComponent(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function quoteStrayPercents(path: string) {
  const quoted = path.replace(/%(?![0-9A-Fa-f]{2})/gu, '%25')
  try {
    decodeURIComponent(quoted)
    return quoted
  } catch {
    return path
  }
}

function normalizeMarkdownLinkDestination(value: string) {
  const trimmed = value.trim()
  return trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed
}

function splitMarkdownLinkSearchAndHash(value: string) {
  const hashIndex = value.indexOf('#')
  const pathWithSearch = hashIndex >= 0 ? value.slice(0, hashIndex) : value
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : ''
  const queryIndex = pathWithSearch.indexOf('?')
  return {
    path: queryIndex >= 0 ? pathWithSearch.slice(0, queryIndex) : pathWithSearch,
    hash,
  }
}

function parsePositiveInt(raw: string | undefined) {
  if (raw === undefined) return undefined
  const value = Number.parseInt(raw, DECIMAL_RADIX)
  return value > 0 ? value : undefined
}

export function parseFileUrlHref(href: string) {
  if (!href.trim().toLowerCase().startsWith('file:')) return null
  try {
    const parsed = new URL(href)
    if (parsed.protocol.toLowerCase() !== 'file:') return null
    const host = parsed.hostname.toLowerCase()
    const uncHostname = host === '' || host === 'localhost' ? '' : parsed.hostname
    const path = uncHostname
      ? `\\\\${uncHostname}${parsed.pathname.replaceAll('/', '\\')}`
      : parsed.pathname
    if (path.length === 0) return null
    return { path: stripSlashPrefixedWindowsDrive(quoteStrayPercents(path)), hash: parsed.hash }
  } catch {
    return null
  }
}

export function splitFilePathPosition(path: string, hash = '') {
  const suffixMatch = POSITION_SUFFIX_CAPTURE_PATTERN.exec(path)
  const match = suffixMatch ?? POSITION_HASH_PATTERN.exec(hash)
  const line = parsePositiveInt(match?.[LINE_CAPTURE_INDEX])
  const cleanPath = suffixMatch ? path.slice(0, -suffixMatch[0].length) : path
  const isDirectory = cleanPath.endsWith('/') || cleanPath.endsWith('\\')
  const column = parsePositiveInt(match?.[COLUMN_CAPTURE_INDEX])
  const parsedEndLine = parsePositiveInt(match?.[END_LINE_CAPTURE_INDEX])
  const endLine =
    line !== undefined && parsedEndLine !== undefined && parsedEndLine > line
      ? parsedEndLine
      : undefined
  return {
    path: cleanPath,
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    ...(endLine === undefined ? {} : { endLine }),
    ...(isDirectory ? { isDirectory: true } : {}),
  } satisfies ParsedFileLink
}

function looksLikePosixFilesystemPath(path: string, hasLinePosition = false) {
  if (!path.startsWith('/')) return false
  if (POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true
  if (POSITION_SUFFIX_PATTERN.test(path)) return true
  const basename = path.slice(path.lastIndexOf('/') + 1)
  if (hasLinePosition && basename.length > 0) return true
  return isExtensionlessFileName(basename) || hasExtensionOrIsDotfile(basename.trimEnd())
}

function looksLikeFilePath(path: string, authoredPath: string, hasLinePosition = false) {
  if (isWindowsAbsolutePath(path) || RELATIVE_PATH_PREFIX_PATTERN.test(path)) return true
  if (path.startsWith('/')) return looksLikePosixFilesystemPath(authoredPath, hasLinePosition)
  if (isExtensionlessFileName(path) || DOTFILE_NAME_PATTERN.test(path)) return true
  return RELATIVE_FILE_PATH_PATTERN.test(authoredPath) || RELATIVE_FILE_NAME_PATTERN.test(path)
}

function hasExternalScheme(path: string) {
  if (isWindowsAbsolutePath(path)) return false
  const match = EXTERNAL_SCHEME_PATTERN.exec(path)
  if (!match) return false
  const rest = match[SCHEME_REST_CAPTURE_INDEX] ?? ''
  return rest.startsWith('//') || !POSITION_ONLY_PATTERN.test(rest)
}

function parseFilePathLink(path: string, hash: string, isFileUrl = false) {
  const position = splitFilePathPosition(path, hash)
  if (ROOT_ONLY_PATH_PATTERN.test(position.path)) return null
  if (ELIDED_PATH_SEGMENT_PATTERN.test(position.path)) return null
  if (!isFileUrl && !looksLikeFilePath(position.path, path, position.line !== undefined)) {
    return null
  }
  return position
}

export function parseMarkdownFileLink(href: string) {
  const normalized = normalizeMarkdownLinkDestination(href)
  if (normalized.length === 0 || normalized.startsWith('#') || normalized.startsWith('//')) {
    return null
  }

  const fileUrl = normalized.toLowerCase().startsWith('file:') ? parseFileUrlHref(normalized) : null
  const source = fileUrl ?? splitMarkdownLinkSearchAndHash(normalized)
  const path = stripSlashPrefixedWindowsDrive(
    safeDecodeURIComponent(source.path.trim()).replace(STRAY_INVISIBLE_PREFIX_PATTERN, ''),
  )
  const hash = safeDecodeURIComponent(source.hash.trim())
  if (path.length === 0 || hasExternalScheme(path)) return null

  const position = parseFilePathLink(path, hash, fileUrl !== null)
  if (position || /^[\\/]/u.test(path) || isWindowsAbsolutePath(path)) return position
  if (ESCAPED_CURRENCY_PATTERN.test(path)) return null
  return path.includes('\\') ? parseFilePathLink(path.replaceAll('\\', '/'), hash) : null
}

function looksLikeHostname(segment: string, hasPosition: boolean) {
  if (segment.startsWith('.')) return false
  const lowered = segment.toLowerCase()
  if (lowered === 'localhost' || NUMERIC_DOTTED_PATTERN.test(segment)) return true
  const labels = lowered.split('.')
  const lastLabel = labels.at(-1)
  if (labels.length < MIN_HOSTNAME_LABELS || lastLabel === undefined) return false
  if (GENERIC_HOSTNAME_TLDS.some((tld) => tld === lastLabel)) return true
  return !hasPosition && COUNTRY_HOSTNAME_TLDS.some((tld) => tld === lastLabel)
}

function isValidRelativeInlineCodePath(withoutPosition: string, hasPosition: boolean) {
  if (withoutPosition.endsWith('/')) return false
  const decodedPath = safeDecodeURIComponent(splitMarkdownLinkSearchAndHash(withoutPosition).path)
  if (/[&',!#%?]/u.test(decodedPath)) return false
  const firstSegment = withoutPosition.split('/', 1)[0] ?? withoutPosition
  if (looksLikeHostname(firstSegment, hasPosition)) return false
  const cleanPath = withoutPosition.replace(/[/\\]+$/u, '')
  const basename = cleanPath.slice(cleanPath.lastIndexOf('/') + 1)
  if (VERSION_SUFFIX_PATTERN.test(basename)) return false
  if (hasExtensionOrIsDotfile(basename) || isExtensionlessFileName(basename)) return true
  if (!hasPosition) return false
  return !withoutPosition.includes('/') || ANY_FILE_EXTENSION_PATTERN.test(basename)
}

function isRejectedInlineCodeShape(trimmed: string) {
  return (
    trimmed.length === 0 ||
    trimmed.includes('`') ||
    /[<>]/u.test(trimmed) ||
    INLINE_CODE_WHITESPACE_PATTERN.test(trimmed) ||
    ESCAPED_CURRENCY_PATTERN.test(trimmed)
  )
}

/**
 * Classifies an inline code span as a file path reference when it clearly names a file
 * (a path with a known extension/dotfile/extensionless file name, or a file name with `:line`/`#L`).
 * Rejects URLs, shell variables, globs, host:port strings, and bare words.
 */
export function parseInlineCodeFilePath(codeText: string) {
  const trimmed = codeText.trim()
  if (isRejectedInlineCodeShape(trimmed)) return null
  const candidate = isWindowsAbsolutePath(trimmed) ? trimmed : trimmed.replaceAll('\\', '/')
  if (/^\S*:\/\//u.test(candidate) || /^\$[A-Z_][A-Z0-9_]*\//u.test(candidate)) return null

  const positionMatch = INLINE_CODE_POSITION_PATTERN.exec(candidate)
  const hasPosition = positionMatch !== null
  const withoutPosition = hasPosition ? candidate.slice(0, positionMatch.index) : candidate
  if (
    /[#?*]/u.test(withoutPosition) ||
    (!hasPosition && !PATH_SEPARATOR_PATTERN.test(candidate)) ||
    ELIDED_PATH_SEGMENT_PATTERN.test(withoutPosition) ||
    ROOT_ONLY_PATH_PATTERN.test(withoutPosition)
  ) {
    return null
  }

  const hasExplicitPathShape =
    RELATIVE_PATH_PREFIX_PATTERN.test(candidate) ||
    candidate.startsWith('/') ||
    isWindowsAbsolutePath(candidate)
  if (!hasExplicitPathShape && !isValidRelativeInlineCodePath(withoutPosition, hasPosition)) {
    return null
  }

  return parseMarkdownFileLink(candidate)
}
