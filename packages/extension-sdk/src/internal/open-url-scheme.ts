/**
 * Which schemes a manifest's `openUrlSchemes` may declare, so its Memory notes' links open in
 * another app, each after the person allows it once (Q53, Q66 in ADR 0097). `https` links open
 * without a declaration. A declared scheme opens only when it is on
 * `OPEN_URL_SCHEME_POLICY.ALLOWED`, a short list of note and knowledge apps whose links open or
 * change a note (Obsidian's `new` makes one, Bear's `add-text` and `trash` change one), which
 * OpenWaggle reviews and ships; adding one is a change to that list. Since a link may change a
 * note, each scheme opens only after the person allows it for that extension. `REFUSED` and
 * `REFUSED_PREFIXES` stay as a second check whatever the list says: they run code, read local
 * files, reach the browser's or the system's own pages, start a system tool or store, or belong to
 * OpenWaggle. A declared scheme that does not open is dropped with a warning, never failing the
 * manifest, so changing the list never stops an extension.
 */
export const OPEN_URL_SCHEME = {
  MAX_LENGTH: 32,
  MAX_ITEMS: 8,
  PATTERN: /^[a-z][a-z0-9+.-]*$/,
  WEB: 'https',
} as const

/**
 * Which declared schemes open. Kept apart from `OPEN_URL_SCHEME`, and as plain lists rather than
 * frozen ones or Sets, so a bundle that reads only the name rule (the renderer's manifest schema)
 * leaves them out.
 */
export const OPEN_URL_SCHEME_POLICY = {
  ALLOWED: [
    'obsidian',
    'logseq',
    'zotero',
    'notion',
    'bear',
    // DEVONthink: the scheme only opens one record of a database by its id.
    'x-devonthink-item',
    // Joplin: its links only open a note, a notebook or a tag.
    'joplin',
  ],
  REFUSED: [
    'http',
    'file',
    'javascript',
    'data',
    'vbscript',
    'about',
    'blob',
    'filesystem',
    'devtools',
    'view-source',
    'search-ms',
  ],
  REFUSED_PREFIXES: ['openwaggle', 'ms-', 'x-apple', 'itms', 'chrome', 'microsoft'],
} as const satisfies Record<string, readonly string[]>

function listed(list: readonly string[], scheme: string) {
  return list.includes(scheme)
}

/** Why `value` is not a URL scheme name (lowercase, without the colon), or null when it is one. */
export function openUrlSchemeNameProblem(value: string) {
  if (value.length > OPEN_URL_SCHEME.MAX_LENGTH) {
    return `Must be at most ${OPEN_URL_SCHEME.MAX_LENGTH} characters.`
  }
  if (!OPEN_URL_SCHEME.PATTERN.test(value)) {
    return 'Must be a URL scheme without the colon: a lowercase letter, then lowercase letters, digits, "+", "-" or ".".'
  }
  return null
}

/**
 * Why OpenWaggle never opens a note link with `scheme` (lowercase, without the colon) for an
 * extension that declares it, or null when it opens once the person allows it. The Host and the
 * window run the same rule before they open a link, so a manifest read before the list changed
 * opens nothing the list no longer allows.
 */
export function openUrlSchemeProblem(scheme: string) {
  const nameProblem = openUrlSchemeNameProblem(scheme)
  if (nameProblem !== null) return nameProblem
  if (scheme === OPEN_URL_SCHEME.WEB) return 'it opens without being declared.'
  if (
    listed(OPEN_URL_SCHEME_POLICY.REFUSED, scheme) ||
    OPEN_URL_SCHEME_POLICY.REFUSED_PREFIXES.some((prefix) => scheme.startsWith(prefix))
  ) {
    return 'OpenWaggle never opens it for an extension.'
  }
  if (!listed(OPEN_URL_SCHEME_POLICY.ALLOWED, scheme)) {
    return "it is not on OpenWaggle's list of apps whose links open or change a note."
  }
  return null
}

/** A declared scheme OpenWaggle leaves out: its place in `openUrlSchemes`, and why. */
export interface IgnoredOpenUrlScheme {
  readonly index: number
  readonly scheme: string
  readonly reason: string
}

/** Splits a manifest's `openUrlSchemes` into the schemes that open and the ones left out. */
export function partitionOpenUrlSchemes(declared: readonly string[]) {
  const opened: string[] = []
  const ignored: IgnoredOpenUrlScheme[] = []
  for (const [index, scheme] of declared.entries()) {
    const reason = openUrlSchemeProblem(scheme)
    if (reason === null) opened.push(scheme)
    else ignored.push({ index, scheme, reason })
  }
  return { opened, ignored }
}

/**
 * The warning for a declared scheme OpenWaggle ignores, as the SDK and the Host word it: "Ignored
 * craft: it is not on …". The reason never names the scheme again.
 */
export function ignoredOpenUrlSchemeMessage(ignored: IgnoredOpenUrlScheme) {
  return `Ignored ${ignored.scheme}: ${ignored.reason}`
}
