/**
 * Pure magic-byte and static-SVG validation for fetched favicons, plus `<link rel="icon">` HTML
 * head extraction. Derives MIME types strictly from verified bytes so HTML login redirects or
 * executable SVGs never reach the renderer as `data:` image URLs.
 */

export const MAX_FAVICON_IMAGE_BYTES = 65_536
export const MAX_FAVICON_SVG_BYTES = 32_768
export const MAX_FAVICON_HTML_BYTES = 65_536
const MAX_INLINE_DATA_URL_PAYLOAD_LENGTH = 131_072

const MIN_ICO_BYTES = 4
const MIN_PNG_BYTES = 8
const MIN_GIF_BYTES = 6
const MIN_JPEG_BYTES = 3
const MIN_WEBP_BYTES = 12

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const GIF87_SIGNATURE = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const
const GIF89_SIGNATURE = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46] as const
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50] as const
const WEBP_OFFSET = 8
const ICO_TYPE_BYTE = 1
const CUR_TYPE_BYTE = 2
const ICO_TYPE_INDEX = 2
const ICO_RESERVED_HIGH_INDEX = 3

/*
 * These patterns stay linear on hostile text: a project icon may be a 512 KB file from any cloned
 * repository, scanned in the main process. `\s*["']?\s*` backtracks quadratically over a run of
 * spaces, so quotes and spaces are one class; a `<link` with no `>` stops at the next `<`.
 */
const UNSAFE_SVG_PATTERN =
  /<\s*(?:script|foreignobject|iframe|object|embed|meta|animate|animatetransform|animatemotion|set|use|image|feimage)\b|<!\s*(?:doctype|entity)\b|\bon[a-z]+\s*=|javascript:|vbscript:|data\s*:\s*text\/html|@import\b|expression\s*\(|(?:xlink:)?href\s*=[\s"']*(?:https?:|\/\/)|url\s*\([\s"']*(?:https?:|\/\/)/iu

const LINK_TAG_PATTERN = /<link\b[^<>]*>/giu
// A name starts only where no name character precedes it, so a long run of them is tried once.
const ATTR_PATTERN =
  /(?<![-a-zA-Z0-9_:.])([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gu
const DATA_URL_PATTERN = /^data:([^,;]*)(;base64)?,(.*)$/isu
const HEAD_CLOSE_PATTERN = /<\/head\s*>/iu

const ATTR_DOUBLE_GROUP = 2
const ATTR_SINGLE_GROUP = 3
const ATTR_UNQUOTED_GROUP = 4
const DATA_BASE64_GROUP = 2
const DATA_PAYLOAD_GROUP = 3
const PREFERRED_ICON_PRIORITY = 0
const FALLBACK_ICON_PRIORITY = 1

function matchesBytesAt(bytes: Uint8Array, offset: number, signature: readonly number[]) {
  if (bytes.length < offset + signature.length) return false
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

function isIcoOrCur(bytes: Uint8Array) {
  return (
    bytes.length >= MIN_ICO_BYTES &&
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    (bytes[ICO_TYPE_INDEX] === ICO_TYPE_BYTE || bytes[ICO_TYPE_INDEX] === CUR_TYPE_BYTE) &&
    bytes[ICO_RESERVED_HIGH_INDEX] === 0
  )
}

function isSafeStaticSvg(bytes: Uint8Array, maxSvgBytes: number) {
  if (bytes.length === 0 || bytes.length > maxSvgBytes) return false
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart()
  const lower = text.toLowerCase()
  const startsAsSvg =
    lower.startsWith('<svg') || (lower.startsWith('<?xml') && lower.includes('<svg'))
  if (!startsAsSvg) return false
  return !UNSAFE_SVG_PATTERN.test(text)
}

export interface SafeImageLimits {
  readonly maxBytes: number
  readonly maxSvgBytes: number
}

const FAVICON_LIMITS = {
  maxBytes: MAX_FAVICON_IMAGE_BYTES,
  maxSvgBytes: MAX_FAVICON_SVG_BYTES,
} as const satisfies SafeImageLimits

/**
 * Returns the verified image MIME type for `bytes`, or `null` when not a safe image within
 * `limits`. Project icons raise the limits; a favicon fetched from a web page keeps the defaults.
 */
export function detectSafeImageMime(bytes: Uint8Array, limits: SafeImageLimits) {
  if (bytes.length === 0 || bytes.length > limits.maxBytes) return null
  if (bytes.length >= MIN_PNG_BYTES && matchesBytesAt(bytes, 0, PNG_SIGNATURE)) return 'image/png'
  if (isIcoOrCur(bytes)) return 'image/x-icon'
  if (
    bytes.length >= MIN_GIF_BYTES &&
    (matchesBytesAt(bytes, 0, GIF87_SIGNATURE) || matchesBytesAt(bytes, 0, GIF89_SIGNATURE))
  ) {
    return 'image/gif'
  }
  if (bytes.length >= MIN_JPEG_BYTES && matchesBytesAt(bytes, 0, JPEG_SIGNATURE)) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= MIN_WEBP_BYTES &&
    matchesBytesAt(bytes, 0, RIFF_SIGNATURE) &&
    matchesBytesAt(bytes, WEBP_OFFSET, WEBP_SIGNATURE)
  ) {
    return 'image/webp'
  }
  if (isSafeStaticSvg(bytes, limits.maxSvgBytes)) return 'image/svg+xml'
  return null
}

/** Returns the verified image MIME type for `bytes`, or `null` when not a safe favicon image. */
export function detectSafeFaviconMime(bytes: Uint8Array) {
  return detectSafeImageMime(bytes, FAVICON_LIMITS)
}

/** Encodes verified image bytes as a safe `data:` image URL, or `null` when invalid. */
export function encodeSafeImageDataUrl(bytes: Uint8Array, limits: SafeImageLimits) {
  const mime = detectSafeImageMime(bytes, limits)
  if (!mime) return null
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

/** Encodes verified favicon bytes as a safe `data:` image URL, or `null` when invalid. */
export function encodeSafeFaviconDataUrl(bytes: Uint8Array) {
  return encodeSafeImageDataUrl(bytes, FAVICON_LIMITS)
}

/** Validates an inline `data:` icon href from HTML and re-encodes it with a sniffed MIME type. */
export function validateInlineFaviconDataUrl(rawHref: string) {
  const match = DATA_URL_PATTERN.exec(rawHref.trim())
  if (!match) return null
  const isBase64 = Boolean(match[DATA_BASE64_GROUP])
  const payload = match[DATA_PAYLOAD_GROUP] ?? ''
  if (payload.length === 0 || payload.length > MAX_INLINE_DATA_URL_PAYLOAD_LENGTH) return null
  try {
    const bytes = isBase64
      ? Uint8Array.from(Buffer.from(payload, 'base64'))
      : new TextEncoder().encode(decodeURIComponent(payload))
    return encodeSafeFaviconDataUrl(bytes)
  } catch {
    return null
  }
}

function parseLinkAttributes(tag: string) {
  const attrs = new Map<string, string>()
  for (const match of tag.matchAll(ATTR_PATTERN)) {
    const name = match[1]?.toLowerCase()
    const value =
      match[ATTR_DOUBLE_GROUP] ?? match[ATTR_SINGLE_GROUP] ?? match[ATTR_UNQUOTED_GROUP] ?? ''
    if (name) attrs.set(name, value)
  }
  return attrs
}

function iconPriorityForRel(rel: string) {
  const tokens = rel
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 0)
  if (tokens.includes('mask-icon')) return null
  if (tokens.includes('icon')) return PREFERRED_ICON_PRIORITY
  if (tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed')) {
    return FALLBACK_ICON_PRIORITY
  }
  return null
}

/** Extracts prioritized `<link rel="icon">` href candidates from an HTML document's `<head>`. */
export function extractFaviconCandidatesFromHtml(html: string) {
  const headCloseMatch = HEAD_CLOSE_PATTERN.exec(html)
  const searchRegion = headCloseMatch ? html.slice(0, headCloseMatch.index) : html
  const scored: { readonly priority: number; readonly href: string }[] = []
  const seen = new Set<string>()

  for (const match of searchRegion.matchAll(LINK_TAG_PATTERN)) {
    const attrs = parseLinkAttributes(match[0])
    const rel = attrs.get('rel')
    const href = attrs.get('href')?.trim()
    if (!rel || !href) continue
    const priority = iconPriorityForRel(rel)
    if (priority === null || seen.has(href)) continue
    seen.add(href)
    scored.push({ priority, href })
  }

  scored.sort((left, right) => left.priority - right.priority)
  return scored.map((entry) => entry.href)
}
