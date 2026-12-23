/**
 * Which note links OpenWaggle opens (Q53, Q66, ADR 0097). An `https:` link opens in the browser. A
 * link with another scheme opens in the app that handles it only when the scheme is on the SDK's
 * allow list and not refused, the note's extension declares it in its manifest's `openUrlSchemes`,
 * and the person allowed that scheme for that extension once.
 *
 * Every check reads the link as `new URL` normalises it, and what opens is that normalised `href`,
 * never the provider's text. A link with a control character, a space or DEL anywhere, a user name
 * or password, or more than `NOTE_OPEN_URL_MAX_LENGTH` characters is refused rather than repaired.
 */
import {
  OPEN_URL_SCHEME,
  openUrlSchemeProblem,
} from '@openwaggle/extension-sdk/internal/open-url-scheme'
import { NOTE_OPEN_URL_MAX_LENGTH } from '@shared/constants/memory'
import { hasUnsafeNoteUrlCharacter } from '@shared/utils/note-open-url'

const WEB_SCHEME = OPEN_URL_SCHEME.WEB

/** A scheme name and its colon at the start of a link, as a URL parser would read it. */
const LEADING_SCHEME = /^([a-z][a-z0-9+.-]*):/iu

/**
 * The scheme a link starts with, lowercase and without the colon, for a log, or null. It reads only
 * the first characters, so a link too long to open is never parsed whole.
 */
export function noteLinkScheme(url: string) {
  const match = LEADING_SCHEME.exec(url.slice(0, OPEN_URL_SCHEME.MAX_LENGTH + 1))
  return match?.[1]?.toLowerCase() ?? null
}

export type NoteLinkVerdict =
  | { readonly kind: 'web'; readonly href: string }
  /** A scheme the extension declares; it opens once the person allowed it. */
  | { readonly kind: 'declared'; readonly scheme: string; readonly href: string }
  /** `scheme` is null when the link is not an absolute URL. */
  | { readonly kind: 'refused'; readonly scheme: string | null; readonly reason: string }

function refused(scheme: string | null, reason: string) {
  return { kind: 'refused', scheme, reason } satisfies NoteLinkVerdict
}

type ParsedNoteLink =
  | { readonly kind: 'parsed'; readonly scheme: string; readonly href: string }
  | Extract<NoteLinkVerdict, { readonly kind: 'refused' }>

/** Why the link is refused before any scheme rule, or null. */
function linkProblem(url: string) {
  if (url.length > NOTE_OPEN_URL_MAX_LENGTH) return refused(noteLinkScheme(url), 'too long')
  if (hasUnsafeNoteUrlCharacter(url)) return refused(null, 'holds a control character or a space')
  if (!URL.canParse(url)) return refused(null, 'not a link')
  return null
}

/** The link as `new URL` normalises it, or why it is refused before any scheme rule. */
function parsedNoteLink(url: string) {
  const problem = linkProblem(url)
  if (problem !== null) return problem
  const parsed = new URL(url)
  const scheme = parsed.protocol.replace(/:$/u, '')
  const link: ParsedNoteLink =
    parsed.username !== '' || parsed.password !== ''
      ? refused(scheme, 'carries a user name or password')
      : parsed.href.length > NOTE_OPEN_URL_MAX_LENGTH
        ? refused(scheme, 'too long')
        : { kind: 'parsed', scheme, href: parsed.href }
  return link
}

/** Whether a note's link may open, given the schemes its extension declares. */
export function noteLinkVerdict(url: string, declaredSchemes: readonly string[]) {
  const link = parsedNoteLink(url)
  if (link.kind === 'refused') return link
  if (link.scheme === WEB_SCHEME) {
    return { kind: 'web', href: link.href } satisfies NoteLinkVerdict
  }
  const problem = openUrlSchemeProblem(link.scheme)
  if (problem !== null) return refused(link.scheme, problem)
  if (!declaredSchemes.includes(link.scheme)) {
    return refused(link.scheme, 'not declared in the manifest')
  }
  return { kind: 'declared', scheme: link.scheme, href: link.href } satisfies NoteLinkVerdict
}

/**
 * The normalised link the window may open, or null. The window knows no manifest and no Allow, so
 * it checks only what needs neither: the link itself, the refusals and the SDK's allow list. The
 * Session Host checked the declaration, the Allow and the note's current link before it answered.
 */
export function openableNoteLinkHref(url: string) {
  const link = parsedNoteLink(url)
  if (link.kind === 'refused') return null
  return link.scheme === WEB_SCHEME || openUrlSchemeProblem(link.scheme) === null ? link.href : null
}
