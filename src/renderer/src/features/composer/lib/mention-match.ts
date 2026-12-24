/** `@` mentions a file, `#` a change request of the project. */
export type MentionTrigger = '@' | '#'

export interface MentionMatch {
  readonly trigger: MentionTrigger
  readonly query: string
  /** Where the trigger character sits in the caret's text node. */
  readonly startOffset: number
}

export function findMentionMatch(textContent: string, offset: number) {
  const textBeforeCursor = textContent.slice(0, offset)
  const atIndex = textBeforeCursor.lastIndexOf('@')
  if (atIndex === -1) return null
  if (atIndex > 0 && !/\s/.test(textBeforeCursor.charAt(atIndex - 1))) return null

  const query = textBeforeCursor.slice(atIndex + 1)
  if (/\s/.test(query)) return null
  const match: MentionMatch = { trigger: '@', query, startOffset: atIndex }
  return match
}

/**
 * `#` opens the change request list at the start of a line or after a space or an opening bracket,
 * never inside a word (`issue#3`, a URL's `/#anchor`, `@#symbol`). Its query is one word, a number
 * or a title word, so `# Heading` and `## Heading` never match.
 */
const CHANGE_REQUEST_TRIGGER = /(?:^|[\s\p{Ps}])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)?$/u
const CODE_FENCE = /^ {0,3}(?:`{3}|~{3})/u
/** Fences and backticks come in pairs: an odd count leaves the caret inside code. */
const PAIR = 2

/** Inside a fenced block or an inline code span, from the text before the caret. */
function insideCode(textBefore: string) {
  const lines = textBefore.split('\n')
  const line = lines.pop() ?? ''
  const fences = lines.filter((written) => CODE_FENCE.test(written)).length
  return fences % PAIR === 1 || (line.split('`').length - 1) % PAIR === 1
}

/**
 * The `#` match at the caret. `textBefore` reads everything the editor holds before the caret, and
 * is only asked for when the caret's own text could hold a match.
 */
export function findChangeRequestMatch(
  textContent: string,
  offset: number,
  textBefore: () => string,
) {
  const textBeforeCursor = textContent.slice(0, offset)
  const found = CHANGE_REQUEST_TRIGGER.exec(textBeforeCursor)
  if (!found || insideCode(textBefore())) return null
  const query = found[1] ?? ''
  const match: MentionMatch = {
    trigger: '#',
    query,
    startOffset: textBeforeCursor.length - query.length - 1,
  }
  return match
}
