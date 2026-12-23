/**
 * Which note links OpenWaggle opens (Q53, ADR 0097). An `https:` link opens in the browser. A link
 * with another scheme opens in the app that handles it only when the note's extension declares the
 * scheme in its manifest's `openUrlSchemes`, the SDK's rule does not refuse it, and the person
 * allowed that scheme for that extension once. The Host keeps or drops a provider's link by the
 * first two, and checks all three again before the window opens one.
 */
import { openUrlSchemeProblem } from '@openwaggle/extension-sdk/internal/manifest-primitives'
import { OPEN_URL_SCHEME } from '@openwaggle/extension-sdk/internal/open-url-scheme'
import { NOTE_OPEN_URL_MAX_LENGTH } from '@shared/constants/memory'

const WEB_SCHEME = OPEN_URL_SCHEME.WEB

/** The scheme of `url`, lowercase and without the colon, or null when it is not an absolute URL. */
export function noteLinkScheme(url: string) {
  if (!URL.canParse(url)) return null
  return new URL(url).protocol.replace(/:$/u, '')
}

export type NoteLinkVerdict =
  | { readonly kind: 'web' }
  /** A scheme the extension declares; it opens once the person allowed it. */
  | { readonly kind: 'declared'; readonly scheme: string }
  /** `scheme` is null when the link is not an absolute URL. */
  | { readonly kind: 'refused'; readonly scheme: string | null; readonly reason: string }

function refused(scheme: string | null, reason: string) {
  return { kind: 'refused', scheme, reason } satisfies NoteLinkVerdict
}

/** Whether a note's link may open, given the schemes its extension declares. */
export function noteLinkVerdict(url: string, declaredSchemes: readonly string[]) {
  const scheme = noteLinkScheme(url)
  if (scheme === null) return refused(scheme, 'not a link')
  if (url.length > NOTE_OPEN_URL_MAX_LENGTH) return refused(scheme, 'too long')
  if (scheme === WEB_SCHEME) return { kind: 'web' } satisfies NoteLinkVerdict
  const problem = openUrlSchemeProblem(scheme)
  if (problem !== null) return refused(scheme, problem)
  if (!declaredSchemes.includes(scheme)) return refused(scheme, 'not declared in the manifest')
  return { kind: 'declared', scheme } satisfies NoteLinkVerdict
}

/** Whether the window may open `url` at all: https, or a scheme the SDK's rule does not refuse. */
export function isOpenableNoteLink(url: string) {
  const scheme = noteLinkScheme(url)
  return (
    scheme !== null &&
    url.length <= NOTE_OPEN_URL_MAX_LENGTH &&
    (scheme === WEB_SCHEME || openUrlSchemeProblem(scheme) === null)
  )
}
