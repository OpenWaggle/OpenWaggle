/**
 * How a Session search matches a Session's linked change request (#702, story 16). The sidebar,
 * the command palette and the Host's catalog search all use it, so a query finds the same
 * Sessions wherever it is typed.
 *
 * A query that is only a reference names the request by its number: `#123` on GitHub and TanStack
 * Source, `!123` on GitLab, and the bare `123` on any of them. Otherwise every word of the query
 * must be in the request's title, as the sidebar matches a Session's own title; a word of digits
 * matches only a whole word, so `12` does not find "Bump to 1234". A request the person dismissed
 * is not passed in: its callers read only the links that stand.
 */

/** What a search reads of a linked request. */
export interface SearchableChangeRequest {
  readonly provider: string | null
  readonly number: number | null
  readonly title: string | null
}

/** Why a request matched: its number named it, or its title holds every word. */
export type ChangeRequestSearchMatchKind = 'number' | 'title'

const REFERENCE = /^(?<sign>[#!]?)(?<digits>\d+)$/u
const DIGITS = /^\d+$/u
const WORD_CHARACTER = /[\p{L}\p{N}]/u
/** What `İ` lowercases to: `i` and a combining dot above. */
const DOTTED_I = 'i\u0307'

/**
 * Unicode case folding, as the Host's archived-items search folds (`foldSearchText`): composed
 * and decomposed accents fold alike, and `İ` folds to `i`.
 */
function fold(value: string) {
  return value.normalize('NFC').toLowerCase().replaceAll(DOTTED_I, 'i')
}

/** The query as a reference: the sign it was written with and the number, or null. */
function referenceOf(foldedQuery: string) {
  const groups = REFERENCE.exec(foldedQuery)?.groups
  if (groups === undefined) return null
  const number = Number(groups.digits)
  return Number.isSafeInteger(number) ? { sign: groups.sign ?? '', number } : null
}

/** The query names a request by its number alone, which the Host can search at any length. */
export function isChangeRequestReferenceQuery(query: string) {
  return referenceOf(fold(query.trim())) !== null
}

function signFits(sign: string, provider: string | null) {
  if (sign === '#') return provider !== 'gitlab'
  if (sign === '!') return provider === 'gitlab'
  return true
}

function holdsWholeWord(text: string, word: string) {
  let index = text.indexOf(word)
  while (index !== -1) {
    const before = text.charAt(index - 1)
    const after = text.charAt(index + word.length)
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true
    index = text.indexOf(word, index + 1)
  }
  return false
}

/** A word of digits only as a whole word; any other word anywhere in the text. */
function holdsWord(text: string, word: string) {
  return DIGITS.test(word) ? holdsWholeWord(text, word) : text.includes(word)
}

function titleHolds(title: string, words: readonly string[]) {
  const folded = fold(title)
  return words.every((word) => holdsWord(folded, word))
}

/** Why `request` matches `query`, or null when it does not. */
export function changeRequestSearchMatch(request: SearchableChangeRequest, query: string) {
  const folded = fold(query.trim())
  if (folded === '') return null
  const reference = referenceOf(folded)
  if (
    reference !== null &&
    request.number === reference.number &&
    signFits(reference.sign, request.provider)
  ) {
    const kind: ChangeRequestSearchMatchKind = 'number'
    return kind
  }
  if (request.title === null || !titleHolds(request.title, folded.split(/\s+/u))) return null
  const kind: ChangeRequestSearchMatchKind = 'title'
  return kind
}

/**
 * The first of `requests` the query names by number, else the first whose title matches, with
 * why it matched; null when none does.
 */
export function findChangeRequestSearchMatch<Request extends SearchableChangeRequest>(
  requests: readonly Request[],
  query: string,
) {
  let byTitle: Request | null = null
  for (const request of requests) {
    const kind = changeRequestSearchMatch(request, query)
    if (kind === 'number') return { request, kind }
    if (kind === 'title' && byTitle === null) byTitle = request
  }
  return byTitle === null ? null : { request: byTitle, kind: 'title' as const }
}
