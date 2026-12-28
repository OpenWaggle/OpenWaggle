import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestWatch } from '@shared/types/change-request-watch'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestGlyph,
  LinkedChangeRequestProviderId,
  LinkedChangeRequestSnapshot,
  LinkedChangeRequestSource,
  LinkedChangeRequestSummaries,
} from '@shared/types/linked-change-request'

/*
 * What the pull request screens read of Linked change requests, flattened from the Host's links
 * and summaries. Pure: the query hooks apply these as their `select`.
 */

/** Where a request's checks stand at the Host's last read; `unknown` before it read them. */
export type LinkedChangeRequestChecksState = 'passing' | 'failing' | 'pending' | 'none' | 'unknown'

export interface LinkedChangeRequestChecksRollup {
  readonly state: LinkedChangeRequestChecksState
  /** Counts at the last read; all zero when the checks are unknown. */
  readonly passed: number
  readonly failed: number
  readonly pending: number
  /** Of `pending`, the checks that wait on a person, such as a workflow run's approval. */
  readonly waiting: number
  readonly failedNames: readonly string[]
}

/** One of a Session's linked requests, as the Summary, the inspector and the Composer show it. */
export interface LinkedChangeRequestView {
  readonly sessionId: SessionId
  /** The same for every Session linked to the request. */
  readonly key: string
  /** Canonical; the target of link, unlink, watch and the checks and conversation reads. */
  readonly url: string
  /** Null for a plain link, or a GitHub-shaped URL on a host Settings do not call GitHub. */
  readonly provider: LinkedChangeRequestProviderId | null
  readonly host: string | null
  /** `owner/name` (a GitLab owner may hold groups); null for a plain link. */
  readonly repository: string | null
  readonly number: number | null
  /** Null until the Host read the request. */
  readonly title: string | null
  readonly state: LinkedChangeRequestSnapshot['state']
  readonly draft: boolean
  readonly checks: LinkedChangeRequestChecksRollup
  readonly reviewDecision: LinkedChangeRequestSnapshot['reviewDecision']
  readonly unresolvedCommentCount: number | null
  readonly source: LinkedChangeRequestSource
  /** Epoch milliseconds. */
  readonly linkedAt: number
  /** When the Host last read the request, epoch milliseconds; null before its first read. */
  readonly readAt: number | null
  readonly watched: boolean
  readonly watch: ChangeRequestWatch | null
}

/** One sidebar row's request glyph: the Session's main request and how many it has. */
export interface SessionChangeRequestRow {
  readonly sessionId: SessionId
  readonly main: LinkedChangeRequestGlyph
  readonly count: number
  /** The Session's agent waits on a watched request whose checks are still running. */
  readonly workingWhileChecksRun: boolean
  readonly requests: readonly LinkedChangeRequestGlyph[]
}

export interface SessionChangeRequestRows {
  readonly rows: ReadonlyMap<SessionId, SessionChangeRequestRow>
  /** A read of every Session reached the Host's bound and left older Sessions out. */
  readonly truncated: boolean
}

const UNKNOWN_CHECKS: LinkedChangeRequestChecksRollup = {
  state: 'unknown',
  passed: 0,
  failed: 0,
  pending: 0,
  waiting: 0,
  failedNames: [],
}

function checksStateOf(checks: NonNullable<LinkedChangeRequestSnapshot['checks']>) {
  if (checks.failed > 0) return 'failing'
  if (checks.pending > 0) return 'pending'
  if (checks.passed > 0) return 'passing'
  return 'none'
}

function checksRollupOf(snapshot: LinkedChangeRequestSnapshot | null) {
  const checks = snapshot?.checks ?? null
  if (checks === null) return UNKNOWN_CHECKS
  const rollup: LinkedChangeRequestChecksRollup = {
    state: checksStateOf(checks),
    ...checks,
    waiting: Math.min(checks.waiting ?? 0, checks.pending),
  }
  return rollup
}

function repositoryOf(link: LinkedChangeRequest) {
  const { owner, repository } = link.identity
  return owner === null || repository === null ? null : `${owner}/${repository}`
}

export function linkedChangeRequestView(link: LinkedChangeRequest) {
  const { snapshot } = link
  const state = snapshot?.state ?? null
  const view: LinkedChangeRequestView = {
    sessionId: link.sessionId,
    key: link.key,
    url: link.identity.url,
    provider: link.identity.provider,
    host: link.identity.host,
    repository: repositoryOf(link),
    number: link.identity.number,
    title: snapshot?.title ?? null,
    state,
    draft: state === 'draft',
    checks: checksRollupOf(snapshot),
    reviewDecision: snapshot?.reviewDecision ?? null,
    unresolvedCommentCount: snapshot?.unresolvedCommentCount ?? null,
    source: link.source,
    linkedAt: link.linkedAt,
    readAt: snapshot?.readAt ?? null,
    watched: link.watch !== null,
    watch: link.watch,
  }
  return view
}

export function linkedChangeRequestViews(links: readonly LinkedChangeRequest[]) {
  return links.map(linkedChangeRequestView)
}

/** The summaries by Session, each with its main request picked out. */
export function sessionChangeRequestRows(read: LinkedChangeRequestSummaries) {
  const rows = new Map<SessionId, SessionChangeRequestRow>()
  for (const summary of read.summaries) {
    const main =
      summary.requests.find((request) => request.key === summary.mainKey) ?? summary.requests[0]
    if (main === undefined) continue
    rows.set(summary.sessionId, {
      sessionId: summary.sessionId,
      main,
      count: summary.requests.length,
      workingWhileChecksRun: summary.workingWhileChecksRun,
      requests: summary.requests,
    })
  }
  const value: SessionChangeRequestRows = { rows, truncated: read.truncated }
  return value
}
