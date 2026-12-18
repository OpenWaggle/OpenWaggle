/** Normalised GitHub state of one PR, as `pr:watch` reads it. Bot logins lose their `[bot]` suffix. */

export interface Actor {
  readonly isBot: boolean
  readonly login: string
}

export interface CheckRun {
  readonly appSlug: string | undefined
  readonly conclusion: string | undefined
  /** The check run id; for GitHub Actions it is also the job id `gh run rerun --job` takes. */
  readonly id: number
  readonly isRequired: boolean
  readonly name: string
  readonly runId: number | undefined
  readonly status: string
  readonly url: string | undefined
  readonly workflowName: string | undefined
}

/** A note a check left on a file of the head commit: a GitHub annotation. */
export interface CheckNote {
  readonly check: string
  readonly level: string
  readonly line: number | undefined
  readonly message: string
  readonly path: string
  readonly url: string | undefined
}

/** What `fetchCheckNotes` read: the notes, or why it could not read them. */
export interface CheckNotes {
  readonly notes: readonly CheckNote[]
  readonly unread: string | undefined
}

/** A check run of the head commit with its annotations, as `fetchCheckNotes` reads them. */
export interface AnnotatedCheckRun {
  readonly annotations: readonly Omit<CheckNote, 'check' | 'url'>[]
  readonly conclusion: string | undefined
  readonly name: string
  readonly status: string
  readonly url: string | undefined
}

export interface StatusContext {
  readonly context: string
  readonly isRequired: boolean
  readonly state: string
  readonly url: string | undefined
}

export interface ThreadComment {
  readonly author: Actor
  readonly body: string
  readonly createdAt: string
  readonly id: number
  readonly url: string
}

export interface ReviewThread {
  readonly comments: readonly ThreadComment[]
  readonly id: string
  readonly isOutdated: boolean
  readonly isResolved: boolean
  readonly line: number | undefined
  readonly path: string
}

export interface Reaction {
  readonly content: string
  readonly logins: readonly string[]
}

export interface IssueComment {
  readonly author: Actor
  readonly body: string
  readonly createdAt: string
  readonly id: number
  readonly reactions: readonly Reaction[]
  readonly updatedAt: string
  readonly url: string
}

export interface Review {
  readonly author: Actor
  readonly body: string
  readonly commitSha: string | undefined
  readonly id: number
  readonly state: string
  readonly submittedAt: string | undefined
  readonly url: string
}

export interface PullRequestState {
  readonly checkRuns: readonly CheckRun[]
  readonly comments: readonly IssueComment[]
  readonly headSha: string
  readonly isDraft: boolean
  readonly number: number
  readonly reactions: readonly Reaction[]
  readonly reviewDecision: string | undefined
  readonly reviewRequests: readonly Actor[]
  readonly reviews: readonly Review[]
  readonly state: string
  readonly statusContexts: readonly StatusContext[]
  readonly threads: readonly ReviewThread[]
  /** Check runs GitHub listed without their fields: each exists, in a state this poll cannot tell. */
  readonly unreadCheckRuns: number
  readonly url: string
  readonly viewer: string
}
