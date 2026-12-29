import type { ChangeRequestCheckWaitingOn } from '@shared/types/change-request'
import type { ChangeRequestCheckStatus, VcsChangeRequestDetails } from '@shared/types/git'

/*
 * What stops a change request from merging, one sentence each, for the inspector's Overview.
 * Only a failed or running check that branch protection requires blocks a merge: GitHub merges
 * an `UNSTABLE` pull request (a check that is not required failed), so such a check is a note.
 * A check the host said nothing about is of unknown requirement: a note beside checks it did say
 * about, and "may block" only when nothing else explains a merge the host refuses. A required check
 * that waits on a person (an environment's reviewer) blocks until that person approves it; a
 * workflow run that waits for approval has no checks yet, so it is a note that more may come.
 */

interface BlockerCheck {
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  /** Absent when the host did not say whether branch protection requires it. */
  readonly required?: boolean
  /** What a pending check waits on a person for. */
  readonly waitingOn?: ChangeRequestCheckWaitingOn
}

interface MergeBlockerInput {
  readonly details: VcsChangeRequestDetails
  /** The checks read when it answered, else the request's own list, which has no required flag. */
  readonly checks: readonly BlockerCheck[]
  /** `pull request` or `merge request`. */
  readonly noun: string
  /** The host's name, `GitHub`, for the sentence when it refuses a merge without saying why. */
  readonly site: string
}

export type MergeVerdict =
  | { readonly kind: 'finished'; readonly sentence: string }
  | {
      readonly kind: 'blocked' | 'clear'
      readonly blockers: readonly string[]
      /** How each blocker reads (`blockerKind`), keyed by its sentence. */
      readonly kinds: ReadonlyMap<string, BlockerKind>
      readonly notes: readonly string[]
    }

/**
 * What kind of thing a blocker is, which its glyph says. `blocks` needs someone to fix it: a
 * conflict, a failed required check, a required check waiting for an environment's reviewer,
 * requested changes, a review still required, or a host's refusal. `waits` clears on its own:
 * required checks still running, or the host still working out whether the request can merge.
 * `draft` is the author's choice, not a fault.
 */
export type BlockerKind = 'blocks' | 'waits' | 'draft'

/** `“A”`, `“A” and “B”`, `“A”, “B” and “C”`. */
function quotedList(names: readonly string[]) {
  const quoted = names.map((name) => `“${name}”`)
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1) ?? ''}`
}

/** What a check sentence adds after its verb, by whether it names one check or more. */
type SentenceTail = (plural: boolean) => string

function noTail() {
  return ''
}

function notRequired(plural: boolean) {
  return `, but ${plural ? 'they are' : 'it is'} not required`
}

function mayBlock() {
  return ' and may block a merge'
}

function unknownRequired(site: string) {
  return (plural: boolean) =>
    `, and ${site} has not said whether ${plural ? 'they are' : 'it is'} required`
}

function checkSentence(
  prefix: string,
  names: readonly string[],
  verb: readonly [string, string],
  tail: SentenceTail = noTail,
) {
  const plural = names.length > 1
  return `The ${prefix}${plural ? 'checks' : 'check'} ${quotedList(names)} ${plural ? verb[1] : verb[0]}${tail(plural)}.`
}

function namesWhere(checks: readonly BlockerCheck[], test: (check: BlockerCheck) => boolean) {
  return [...new Set(checks.filter(test).map((check) => check.name))]
}

/** One sentence for the failed checks and one for the cancelled ones, each named. */
function failureSentences(
  prefix: string,
  checks: readonly BlockerCheck[],
  tail: SentenceTail = noTail,
) {
  const failed = namesWhere(checks, (check) => check.status === 'failed')
  const cancelled = namesWhere(checks, (check) => check.status === 'cancelled')
  return [
    ...(failed.length > 0 ? [checkSentence(prefix, failed, ['failed', 'failed'], tail)] : []),
    ...(cancelled.length > 0
      ? [checkSentence(prefix, cancelled, ['was cancelled', 'were cancelled'], tail)]
      : []),
  ]
}

function checkBlockers(checks: readonly BlockerCheck[]) {
  const knowsRequired = checks.some((check) => check.required !== undefined)
  if (!knowsRequired) {
    // Nothing says what is required: a failure may block, as only the host's verdict can tell.
    return {
      failed: [],
      running: [],
      reviewed: [],
      mayBlock: failureSentences('', checks, mayBlock),
    }
  }
  const required = checks.filter((check) => check.required === true)
  const running = namesWhere(
    required,
    (check) => check.status === 'pending' && check.waitingOn === undefined,
  )
  const reviewed = namesWhere(
    required,
    (check) => check.status === 'pending' && check.waitingOn?.kind === 'environment-review',
  )
  return {
    failed: failureSentences('required ', required),
    running:
      running.length > 0
        ? [checkSentence('required ', running, ['is still running', 'are still running'])]
        : [],
    reviewed:
      reviewed.length > 0
        ? [
            checkSentence('required ', reviewed, [
              'waits for a reviewer to approve its environment',
              'wait for a reviewer to approve their environments',
            ]),
          ]
        : [],
    mayBlock: [],
  }
}

/** Workflow runs that wait for approval have started no check yet, so the verdict may change. */
function approvalNotes(checks: readonly BlockerCheck[]) {
  const runs = checks.filter((check) => check.waitingOn?.kind === 'workflow-approval').length
  if (runs === 0) return []
  return [
    runs === 1
      ? '1 workflow run waits for approval; the checks it starts are not counted yet.'
      : `${String(runs)} workflow runs wait for approval; the checks they start are not counted yet.`,
  ]
}

/** Failed checks that do not block: those not required, and, beside known ones, the unknown. */
function failureNotes(checks: readonly BlockerCheck[], site: string) {
  if (!checks.some((check) => check.required !== undefined)) return []
  return [
    ...failureSentences(
      '',
      checks.filter((check) => check.required === false),
      notRequired,
    ),
    ...failureSentences(
      '',
      checks.filter((check) => check.required === undefined),
      unknownRequired(site),
    ),
  ]
}

/** Said for every host: GitHub asks for an approving review, GitLab for an approval. */
const REVIEW_MISSING = 'It needs an approval.'

function reviewBlocker(details: VcsChangeRequestDetails) {
  if (details.reviewDecision === 'changes-requested') return ['A reviewer requested changes.']
  if (details.reviewDecision === 'review-required') return [REVIEW_MISSING]
  return []
}

/**
 * Why Merge cannot run, in one sentence; null when it can. The host's own reason first, else that
 * it gave none, else that it offers no merge method, else that the head commit a merge pins to
 * is unknown. The Merge button and the verdict both say it, so they never disagree.
 */
export function mergeUnavailableReason(
  details: VcsChangeRequestDetails,
  site: string,
  noun: string,
) {
  if (!details.merge.allowed) {
    return details.merge.reason ?? `${site} does not allow a merge yet and has not said why.`
  }
  if (details.merge.methods.length === 0) {
    return `${site} offers no merge method for this ${noun}.`
  }
  if (!details.headCommit) {
    return `OpenWaggle does not know this ${noun}’s head commit yet, so it cannot merge it.`
  }
  return null
}

export function mergeVerdict(input: MergeBlockerInput) {
  const { details, noun } = input
  if (details.state === 'merged' || details.state === 'closed') {
    const finished: MergeVerdict = {
      kind: 'finished',
      sentence: `This ${noun} is ${details.state}.`,
    }
    return finished
  }
  const checks = checkBlockers(input.checks)
  const draft = `This ${noun} is a draft. Mark it ready for review to merge it.`
  const named = [
    ...(details.state === 'draft' ? [draft] : []),
    ...(details.mergeability === 'conflicting'
      ? [`It has conflicts with ${details.baseRef}. Resolve them before merging.`]
      : []),
    ...checks.failed,
    ...checks.running,
    ...checks.reviewed,
    ...reviewBlocker(details),
  ]
  // What the reads cannot name (an out-of-date branch, rules, the account's permission, a
  // mergeability the host is still working out) the host's sentence covers, so a merge the host
  // refuses always has a blocker, and the failed checks of unknown requirement may be why.
  const unavailable = mergeUnavailableReason(details, input.site, noun)
  const blockers =
    named.length > 0 || unavailable === null
      ? named
      : [unavailable, ...(details.merge.allowed ? [] : checks.mayBlock)]
  // The host's own sentence while its mergeability is unknown says it is still working that out
  // (GitHub's `UNKNOWN`): it waits. Every other sentence of the host's is a refusal, and so is each
  // of OpenWaggle's (no merge method, no head commit, a refusal the host gave no reason for).
  const hostOwn = details.merge.allowed ? null : details.merge.reason
  const hostWorking = named.length === 0 && details.mergeability === 'unknown' ? hostOwn : null
  const waits = new Set([...checks.running, ...(hostWorking === null ? [] : [hostWorking])])
  const kindOf = (blocker: string) => {
    const kind: BlockerKind = blocker === draft ? 'draft' : waits.has(blocker) ? 'waits' : 'blocks'
    return kind
  }
  const verdict: MergeVerdict = {
    kind: blockers.length === 0 ? 'clear' : 'blocked',
    blockers,
    kinds: new Map(blockers.map((blocker) => [blocker, kindOf(blocker)])),
    notes: [...failureNotes(input.checks, input.site), ...approvalNotes(input.checks)],
  }
  return verdict
}
