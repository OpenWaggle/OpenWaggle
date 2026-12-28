/**
 * Conversation file link disambiguation, label matching, and Markdown file-link path extraction.
 * Adapted from T3 Code's `fileLinks.ts` and `markdownLinks.ts`.
 */
import {
  isWindowsAbsolutePath,
  type ParsedFileLink,
  parseMarkdownFileLink,
  splitFilePathPosition,
} from './markdown-file-links'

const MIN_DISAMBIGUATION_SEGMENTS = 2
const MIN_COLLIDING_PATHS = 2
const SECOND_CAPTURE_INDEX = 2

const MARKDOWN_INLINE_LINK_PATTERN = /!?\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s)\n]+))/gu

export function fileBasenameOf(pathValue: string) {
  const normalized = pathValue.replaceAll('\\', '/').replace(/\/+$/u, '')
  const slashIndex = normalized.lastIndexOf('/')
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized
}

export function isMarkdownFileLinkLabel(label: string, destination: ParsedFileLink) {
  const normalize = (value: string) =>
    value.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/+$/u, '')
  const trimmed = label.trim()
  const isWindowsDestination = isWindowsAbsolutePath(destination.path)
  const destinationPath = isWindowsDestination
    ? normalize(destination.path).toLowerCase()
    : normalize(destination.path)

  const matchesLabelPosition = (labelPosition: ParsedFileLink) => {
    if (
      (labelPosition.line !== undefined && labelPosition.line !== destination.line) ||
      (labelPosition.column !== undefined && labelPosition.column !== destination.column) ||
      (labelPosition.endLine !== undefined && labelPosition.endLine !== destination.endLine)
    ) {
      return false
    }
    let labelPath = normalize(labelPosition.path)
    if (labelPath.length === 0) return true
    if (isWindowsDestination) labelPath = labelPath.toLowerCase()
    return destinationPath === labelPath || destinationPath.endsWith(`/${labelPath}`)
  }

  const hashIndex = trimmed.lastIndexOf('#')
  if (hashIndex >= 0) {
    const pathPart = trimmed.slice(0, hashIndex)
    const anchored = splitFilePathPosition(pathPart, trimmed.slice(hashIndex))
    if (
      anchored.line !== undefined &&
      anchored.path === pathPart &&
      matchesLabelPosition(anchored)
    ) {
      return true
    }
  }
  return matchesLabelPosition(splitFilePathPosition(trimmed))
}

function fileLinkPathKey(path: string) {
  return path.startsWith('/') ? path : path.replaceAll('\\', '/')
}

function pathParentSegments(pathKey: string) {
  const segments = pathKey.split('/').filter((segment) => segment.length > 0)
  return segments.slice(0, -1)
}

function resolveDisambiguationSuffix(
  segments: readonly string[],
  suffixCounts: ReadonlyMap<string, number>,
) {
  if (segments.length === 0) return undefined
  let resolvedDepth = segments.length
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const candidate = segments.slice(-depth).join('/')
    if (suffixCounts.get(candidate) === 1) {
      resolvedDepth = depth
      break
    }
  }
  const suffixDepth = Math.min(
    segments.length,
    Math.max(resolvedDepth, MIN_DISAMBIGUATION_SEGMENTS),
  )
  return segments.slice(-suffixDepth).join('/')
}

/**
 * When multiple file links in a message share a basename (e.g. two `SKILL.md` files), returns a
 * short parent folder suffix per path (e.g. `skills/ready`) so each link is distinguishable.
 */
export function buildFileLinkParentSuffixByPath(filePaths: readonly string[]) {
  const groups = new Map<string, Set<string>>()
  for (const filePath of filePaths) {
    const pathKey = fileLinkPathKey(filePath)
    const segments = pathKey.split('/').filter((segment) => segment.length > 0)
    const basename = segments.at(-1)?.normalize('NFC')
    if (!basename) continue
    const group = groups.get(basename) ?? new Set<string>()
    group.add(pathKey)
    groups.set(basename, group)
  }

  const suffixByPath = new Map<string, string>()
  for (const group of groups.values()) {
    const uniquePaths = [...group]
    if (uniquePaths.length < MIN_COLLIDING_PATHS) continue

    const parentSegmentsByPath = new Map(
      uniquePaths.map((filePath) => [filePath, pathParentSegments(filePath.normalize('NFC'))]),
    )
    const suffixCounts = new Map<string, number>()
    for (const segments of parentSegmentsByPath.values()) {
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const suffix = segments.slice(-depth).join('/')
        suffixCounts.set(suffix, (suffixCounts.get(suffix) ?? 0) + 1)
      }
    }

    for (const filePath of uniquePaths) {
      const suffix = resolveDisambiguationSuffix(
        parentSegmentsByPath.get(filePath) ?? [],
        suffixCounts,
      )
      if (suffix !== undefined) suffixByPath.set(filePath, suffix)
    }
  }

  return suffixByPath
}

export function formatFileLinkLabel(
  file: ParsedFileLink,
  parentSuffixByPath: ReadonlyMap<string, string>,
) {
  const suffix = parentSuffixByPath.get(fileLinkPathKey(file.path))
  const positionText = file.line
    ? `L${String(file.line)}${
        file.endLine ? `–${String(file.endLine)}` : file.column ? `:C${String(file.column)}` : ''
      }`
    : undefined
  return [fileBasenameOf(file.path), suffix, positionText]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
    .normalize('NFC')
}

export function formatFileLinkTooltip(file: ParsedFileLink, displayPath: string) {
  if (!file.line) return displayPath
  if (file.endLine) return `${displayPath}:${String(file.line)}-${String(file.endLine)}`
  if (file.column) return `${displayPath}:${String(file.line)}:${String(file.column)}`
  return `${displayPath}:${String(file.line)}`
}

/** Extracts file-link paths from Markdown `[label](dest)` links for basename disambiguation. */
export function extractMarkdownFileLinkPaths(markdown: string) {
  const paths: string[] = []
  if (!markdown.includes('](')) return paths
  for (const match of markdown.matchAll(MARKDOWN_INLINE_LINK_PATTERN)) {
    if (match[0].startsWith('!')) continue
    const rawHref = match[1] ?? match[SECOND_CAPTURE_INDEX]
    if (!rawHref) continue
    const parsed = parseMarkdownFileLink(rawHref)
    if (parsed) paths.push(parsed.path)
  }
  return paths
}
