import type { ChangeRequestCheckStatus, VcsChangeRequestDetails } from '@shared/types/git'

/*
 * What stops a change request from merging, one sentence each, for the inspector's Overview.
 * Only a failed or running check that branch protection requires blocks a merge: GitHub merges
 * an `UNSTABLE` pull request (a check that is not required failed), so such a check is a note.
 */

interface BlockerCheck {
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  /** Absent when the host did not say whether branch protection requires it. */
  readonly required?: boolean
}

interface MergeBlockerInput {
  readonly details: VcsChangeRequestDetails
  /** The checks read when it answered, else the request's own list, which has no required flag. */
  readonly checks: readonly BlockerCheck[]
  /** `pull request` or `merge request`. */
  readonly noun: string
}

export type MergeVerdict =
  | { readonly kind: 'finished'; readonly sentence: string }
  | {
      readonly kind: 'blocked' | 'clear'
      readonly blockers: readonly string[]
      /**
       * The blockers that wait rather than failed: required checks still running, an approving
       * review still missing. They clear on their own; the others need someone to act.
       */
      readonly waiting: readonly string[]
      readonly notes: readonly string[]
    }

/** `“A”`, `“A” and “B”`, `“A”, “B” and “C”`. */
function quotedList(names: readonly string[]) {
  const quoted = names.map((name) => `“${name}”`)
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1) ?? ''}`
}

function checkSentence(
  prefix: string,
  names: readonly string[],
  verb: readonly [string, string],
  notRequired = false,
) {
  const plural = names.length > 1
  const tail = notRequired ? `, but ${plural ? 'they are' : 'it is'} not required` : ''
  return `The ${prefix}${plural ? 'checks' : 'check'} ${quotedList(names)} ${plural ? verb[1] : verb[0]}${tail}.`
}

function namesWhere(checks: readonly BlockerCheck[], test: (check: BlockerCheck) => boolean) {
  return [...new Set(checks.filter(test).map((check) => check.name))]
}

/** One sentence for the failed checks and one for the cancelled ones, each named. */
function failureSentences(prefix: string, checks: readonly BlockerCheck[], notRequired = false) {
  const failed = namesWhere(checks, (check) => check.status === 'failed')
  const cancelled = namesWhere(checks, (check) => check.status === 'cancelled')
  return [
    ...(failed.length > 0
      ? [checkSentence(prefix, failed, ['failed', 'failed'], notRequired)]
      : []),
    ...(cancelled.length > 0
      ? [checkSentence(prefix, cancelled, ['was cancelled', 'were cancelled'], notRequired)]
      : []),
  ]
}

function checkBlockers(input: MergeBlockerInput) {
  const { checks, details } = input
  const knowsRequired = checks.some((check) => check.required !== undefined)
  if (!knowsRequired) {
    // Without the required flag only the host's own verdict says whether a failure blocks.
    return { failed: details.merge.allowed ? [] : failureSentences('', checks), running: [] }
  }
  const required = checks.filter((check) => check.required === true)
  const running = namesWhere(required, (check) => check.status === 'pending')
  return {
    failed: failureSentences('required ', required),
    running:
      running.length > 0
        ? [checkSentence('required ', running, ['is still running', 'are still running'])]
        : [],
  }
}

function optionalFailureNotes(checks: readonly BlockerCheck[]) {
  const optional = checks.filter((check) => check.required === false)
  return failureSentences('', optional, true)
}

const REVIEW_MISSING = 'It needs an approving review.'

function reviewBlocker(details: VcsChangeRequestDetails) {
  if (details.reviewDecision === 'changes-requested') return ['A reviewer requested changes.']
  if (details.reviewDecision === 'review-required') return [REVIEW_MISSING]
  return []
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
  const checks = checkBlockers(input)
  const named = [
    ...(details.state === 'draft'
      ? [`This ${noun} is a draft. Mark it ready for review to merge it.`]
      : []),
    ...(details.mergeability === 'conflicting'
      ? [`It has conflicts with ${details.baseRef}. Resolve them before merging.`]
      : []),
    ...checks.failed,
    ...checks.running,
    ...reviewBlocker(details),
  ]
  // The host's own sentence covers what the reads cannot name: an out-of-date branch, rules,
  // the account's permission, or a mergeability the host is still working out.
  const blockers =
    named.length === 0 && !details.merge.allowed && details.merge.reason !== null
      ? [details.merge.reason]
      : named
  const waits = new Set([...checks.running, REVIEW_MISSING])
  const verdict: MergeVerdict = {
    kind: blockers.length === 0 ? 'clear' : 'blocked',
    blockers,
    waiting: blockers.filter((blocker) => waits.has(blocker)),
    notes: optionalFailureNotes(input.checks),
  }
  return verdict
}
