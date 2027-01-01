const REMOTE_REFERENCE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu
const QUERY_OR_FRAGMENT_START = /[?#]/u
/** `/` and `\`, since Windows `path.join` reads both as separators. */
const PATH_SEPARATOR = /[\\/]/u
const ICON_FOLDER_FOR_ROOT_REFERENCES = 'public'
const SIZE_SEPARATOR = /x/iu
const PREFERRED_MANIFEST_ICON_SIZE = 64
const SIZE_GROUP_AT_LEAST_PREFERRED = 0
const SIZE_GROUP_SMALLER = 1
const SIZE_GROUP_UNSIZED = 2

/** `a/./b/../c` → `a/c`; null when the path climbs out of the root it is relative to. */
export function normalizeRelativePath(value: string) {
  const parts: string[] = []
  for (const part of value.split(PATH_SEPARATOR)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return null
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return parts.join('/')
}

function joinRelative(folder: string, name: string) {
  return normalizeRelativePath(folder === '' ? name : `${folder}/${name}`)
}

/**
 * The reference without its query or fragment. A cut, not a `[?#].*$` regex: on a hostile page
 * that regex backtracks quadratically over many `?` before a newline (PR #825 review, P1).
 */
function withoutQueryOrFragment(reference: string) {
  const cut = reference.search(QUERY_OR_FRAGMENT_START)
  return cut === -1 ? reference : reference.slice(0, cut)
}

/**
 * The project files a declared icon reference can mean, best guess first. `containerFolder` is
 * the folder of the page or manifest that declared it, relative to the project root. A reference
 * that starts with `/` is relative to the web root, which tools serve from `public/`. Web
 * addresses and references that climb out of the project give nothing.
 */
export function iconReferenceFiles(reference: string, containerFolder: string) {
  const trimmed = withoutQueryOrFragment(reference.trim()).trim()
  if (trimmed === '' || REMOTE_REFERENCE.test(trimmed)) return []
  const rooted = trimmed.startsWith('/')
  const guesses = rooted
    ? [
        joinRelative(ICON_FOLDER_FOR_ROOT_REFERENCES, trimmed),
        joinRelative('', trimmed),
        joinRelative(containerFolder, trimmed),
      ]
    : [
        joinRelative(containerFolder, trimmed),
        joinRelative(ICON_FOLDER_FOR_ROOT_REFERENCES, trimmed),
      ]
  const files = new Set<string>()
  for (const guess of guesses) {
    if (guess !== null && guess !== '') files.add(guess)
  }
  return [...files]
}

/** The largest side a manifest icon declares in `sizes` (`"48x48 96x96"`), 0 when it names none. */
function largestDeclaredSide(sizes: string | undefined) {
  if (sizes === undefined) return 0
  let largest = 0
  for (const token of sizes.split(/\s+/u)) {
    const [width] = token.split(SIZE_SEPARATOR)
    const side = Number(width)
    if (Number.isFinite(side) && side > largest) largest = side
  }
  return largest
}

export interface ManifestIconEntry {
  readonly src: string
  readonly sizes?: string
}

/**
 * Manifest icon sources ordered by how well they fit a small tile: the smallest one that is at
 * least 64 px wide first, then the larger-than-needed ones, then the smaller ones, then those that
 * declare no size.
 */
export function orderManifestIcons(icons: readonly ManifestIconEntry[]) {
  const withSide = icons.map((icon) => ({ src: icon.src, side: largestDeclaredSide(icon.sizes) }))
  const rank = (side: number) =>
    side >= PREFERRED_MANIFEST_ICON_SIZE
      ? { group: SIZE_GROUP_AT_LEAST_PREFERRED, distance: side - PREFERRED_MANIFEST_ICON_SIZE }
      : side > 0
        ? { group: SIZE_GROUP_SMALLER, distance: PREFERRED_MANIFEST_ICON_SIZE - side }
        : { group: SIZE_GROUP_UNSIZED, distance: 0 }
  return withSide
    .toSorted((left, right) => {
      const a = rank(left.side)
      const b = rank(right.side)
      return a.group - b.group || a.distance - b.distance
    })
    .map((icon) => icon.src)
}
