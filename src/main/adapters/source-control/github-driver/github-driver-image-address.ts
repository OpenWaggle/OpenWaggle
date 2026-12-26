/*
 * Which address the Host fetches for an image a description or comment shows (ADR 0108). Only an
 * `<img>` of the item's own `bodyHTML` qualifies, and only on a host GitHub serves user content
 * from. The window's address is never fetched as given: it only picks which image of the item.
 */

/** github.com's signed attachments, its older attachments and its image proxy. */
const GITHUB_COM_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  'private-user-images.githubusercontent.com',
  'user-images.githubusercontent.com',
  'camo.githubusercontent.com',
])
/** A name shorter than this picks no image: `a.png` could be anyone's. */
const MIN_NAME_LENGTH = 8

const IMG_TAG = /<img\b[^>]*>/giu
const ATTRIBUTE = /\s([a-z-]+)\s*=\s*"([^"]*)"/giu
const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
}

/**
 * The hosts an image of a request on `host` may be fetched from: GitHub's user-content hosts for
 * github.com, the instance and its own subdomains (`media.`, `private-user-images.`) elsewhere.
 * Only on the default port and with no user name or password, which would point the fetch at
 * another service of the same host or hand it credentials.
 */
export function imageHostAllowed(host: string) {
  const own = host.toLowerCase()
  return (url: URL) => {
    if (url.port !== '' || url.username !== '' || url.password !== '') return false
    const candidate = url.hostname.toLowerCase()
    if (own === 'github.com') return GITHUB_COM_IMAGE_HOSTS.has(candidate)
    return candidate === own || candidate.endsWith(`.${own}`)
  }
}

function decoded(value: string) {
  return value.replace(/&(?:amp|quot|#39|lt|gt);/gu, (entity) => ENTITIES[entity] ?? entity)
}

function attributesOf(tag: string) {
  const attributes = new Map<string, string>()
  for (const [, name, value] of tag.matchAll(ATTRIBUTE)) {
    if (name !== undefined && value !== undefined) {
      attributes.set(name.toLowerCase(), decoded(value))
    }
  }
  return attributes
}

function lastSegment(address: string) {
  if (!URL.canParse(address)) return ''
  const segment = new URL(address).pathname.split('/').at(-1) ?? ''
  // A malformed escape (`%E0%A4%A`) keeps the segment as written, so one bad image hides no other.
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Whether an `<img>` shows the image the Markdown names: the same address, the proxied original
 * (`data-canonical-src`), or a signed copy whose file is named after the attachment
 * (`…/user-attachments/assets/<id>` becomes `…/<n>-<id>.png?jwt=…`).
 */
function shows(attributes: ReadonlyMap<string, string>, source: string) {
  const src = attributes.get('src') ?? ''
  if (src === source || attributes.get('data-canonical-src') === source) return true
  const name = lastSegment(source)
  return name.length >= MIN_NAME_LENGTH && lastSegment(src).includes(name)
}

/** The address of the item's `<img>` that shows `source`, or null when the item shows none. */
export function imageAddressIn(bodyHtml: string, source: string) {
  for (const [tag] of bodyHtml.matchAll(IMG_TAG)) {
    const attributes = attributesOf(tag)
    const src = attributes.get('src')
    if (src !== undefined && URL.canParse(src) && shows(attributes, source)) return src
  }
  return null
}
