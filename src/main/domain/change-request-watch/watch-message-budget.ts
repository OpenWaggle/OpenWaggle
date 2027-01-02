import type { CommentChange } from './watch-model'

/*
 * What the messages of a request's watch and an issue's watch share (`watch-message.ts`,
 * `issue-watch-message.ts`): the byte budget the sections draw from, and the section of new
 * comments that fits what the budget has left.
 */

const encoder = new TextEncoder()

export function bytes(text: string) {
  return encoder.encode(text).length
}

export function plural(count: number, what: string) {
  return `${count} ${what}${count === 1 ? '' : 's'}`
}

/** A budget of bytes the sections draw from; it remembers what it had to leave out. */
export function createBudget(limit: number) {
  let left = limit
  const cuts: string[] = []
  return {
    left: () => left,
    take: (text: string) => {
      const size = bytes(text)
      if (size > left) return false
      left -= size
      return true
    },
    cut: (what: string) => {
      cuts.push(what)
    },
    cuts: () => cuts,
  }
}
export type Budget = ReturnType<typeof createBudget>

/** One comment as a line of the message, and whether its body was shortened. */
export interface CommentEntry {
  readonly text: string
  readonly cut: boolean
}

/** Where to read the comments a message left out. */
export interface CommentsSource {
  readonly heading: string
  readonly url: string
  /** The agent tool that reads the watched thing. */
  readonly readTool: string
}

/** The new comments that fit the budget, then a line for those left out; null when none fit. */
export function commentsSection(
  comments: readonly CommentChange[],
  omitted: number,
  budget: Budget,
  source: CommentsSource,
  entryOf: (comment: CommentChange) => CommentEntry,
) {
  if (comments.length === 0) return null
  if (!budget.take(`${source.heading}\n\n`)) return null
  const lines: string[] = []
  let left = omitted
  let shortened = 0
  for (const comment of comments) {
    const entry = entryOf(comment)
    if (!budget.take(`${entry.text}\n`)) {
      left += 1
      continue
    }
    if (entry.cut) shortened += 1
    lines.push(entry.text)
  }
  if (shortened > 0) budget.cut(`${plural(shortened, 'long comment')} shortened`)
  if (left > 0) {
    budget.cut(plural(left, 'comment'))
    lines.push(
      `- ${left} more comment${left === 1 ? '' : 's'}: read ${left === 1 ? 'it' : 'them'} on ${source.url} or with ${source.readTool}.`,
    )
  }
  return `${source.heading}\n\n${lines.join('\n')}`
}
