import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { issueWebUrl, parseIssueUrl } from '@shared/utils/issue-url'

/**
 * The issues a request says it closes, read from its description the way the hosts read it: a
 * closing keyword and the issue, `Closes #12`, `fixes acme/widgets#12` or `Resolved <issue
 * address>`. Each keyword takes one issue, so "Closes #1, closes #2" names two.
 */
const CLOSING_REFERENCE =
  /\b(?:close[sd]?|closing|fix(?:e[sd]|ing)?|resolve[sd]?|resolving)(?::\s*|\s+)(https?:\/\/[^\s)>\]]+|(?:[\w.-]+\/)+[\w.-]+#\d+|#\d+)/giu

/**
 * How much of a description is read: its text is a stranger's, and the patterns below scan it
 * more than once (a run of spaces after "closes", or many unclosed comment openers, is otherwise
 * quadratic and can hold the window for seconds).
 */
const MAX_DESCRIPTION_CHARS = 65_536

const NOT_FOUND = -1

/** Code blocks and HTML comments hold text a reader never sees as the description's own words. */
const HIDDEN_SPANS = [
  { open: '```', close: '```' },
  { open: '<!--', close: '-->' },
] as const

/**
 * The description without its code blocks and comments. It walks the text once with `indexOf`: a
 * regex scanning from each unclosed opener to the end is quadratic, and an opener with no closer
 * after it has none for any later opener of its kind either.
 */
function withoutHiddenSpans(text: string) {
  const exhausted = new Set<string>()
  let kept = ''
  let at = 0
  while (at < text.length) {
    let next: { start: number; end: number } | null = null
    for (const { open, close } of HIDDEN_SPANS) {
      if (exhausted.has(open)) continue
      const start = text.indexOf(open, at)
      const end = start === NOT_FOUND ? NOT_FOUND : text.indexOf(close, start + open.length)
      if (end === NOT_FOUND) {
        exhausted.add(open)
        continue
      }
      if (next === null || start < next.start) next = { start, end: end + close.length }
    }
    if (next === null) break
    kept += text.slice(at, next.start)
    at = next.end
  }
  return kept + text.slice(at)
}

/** The most issues a request shows as closed; a description naming more has written a list. */
const MAX_CLOSED_ISSUES = 5
/** Issue numbers start at one. */
const FIRST_NUMBER = 1

export interface ClosedIssue {
  /** The issue's web address, which opens it on the Issues tab. */
  readonly url: string
  /** How the description names it: `#12`, or `acme/widgets#12` across repositories. */
  readonly label: string
}

function issueOfReference(reference: string, repository: SourceControlRepositoryIdentity) {
  const tracker = repository.provider
  if (/^https?:/iu.test(reference)) {
    const parsed = parseIssueUrl(reference, () => tracker)
    if (parsed?.number == null || parsed.host?.toLowerCase() !== repository.host.toLowerCase()) {
      return null
    }
    const issue: ClosedIssue = { url: parsed.url, label: `#${String(parsed.number)}` }
    return issue
  }
  const [path = '', numberText = ''] = reference.split('#')
  const number = Number(numberText)
  if (!Number.isSafeInteger(number) || number < FIRST_NUMBER) return null
  const slash = path.lastIndexOf('/')
  const across = slash !== NOT_FOUND
  const owner = across ? path.slice(0, slash) : repository.owner
  const name = across ? path.slice(slash + 1) : repository.repository
  const url = issueWebUrl({ tracker, host: repository.host, owner, repository: name }, number)
  const label = across ? `${path}#${String(number)}` : `#${String(number)}`
  const issue: ClosedIssue = { url, label }
  return issue
}

/** The issues the description of a request in `repository` says it closes, in its order, once each. */
export function closingIssues(body: string | null, repository: SourceControlRepositoryIdentity) {
  if (body === null) return []
  const seen = new Set<string>()
  const closed: ClosedIssue[] = []
  for (const match of withoutHiddenSpans(body.slice(0, MAX_DESCRIPTION_CHARS)).matchAll(
    CLOSING_REFERENCE,
  )) {
    const issue = issueOfReference(match[1] ?? '', repository)
    if (issue === null || seen.has(issue.url)) continue
    seen.add(issue.url)
    closed.push(issue)
    if (closed.length === MAX_CLOSED_ISSUES) break
  }
  return closed
}
