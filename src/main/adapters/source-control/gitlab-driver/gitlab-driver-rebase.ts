import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestTarget,
  ChangeRequestValue,
} from '@shared/types/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { gitlabText } from './gitlab-api-text'
import { ok, onRequest } from './gitlab-driver-context'
import { restWrite } from './gitlab-driver-mutation'

/*
 * Update branch by rebase. GitLab's `PUT …/rebase` answers 202 at once and rebases later in a
 * worker (`rebase_async`, lib/api/merge_requests.rb), which can still fail. A done answer would say
 * the branch is updated while it is not, and the re-read request would still offer the rebase. So
 * the driver waits for the worker as GitLab's API docs advise, reading the request with
 * `include_rebase_in_progress`, and answers done once the rebase finished; past 30 s, done with a
 * notice that the rebase only started.
 *
 * The worker's outcome is in `merge_error` once it ended. A rebase that worked clears it
 * (`Repository#rebase`: `update!(rebase_commit_sha:, merge_error: nil)`), one that failed writes
 * its sentence there (MergeRequests::RebaseService, `save_message_on_model`), both before the
 * worker ends, and `rebase_in_progress` is the job's Sidekiq status, set when it is queued and
 * unset after it ran (16.3 to 18.0). So no `merge_error` is done, and one that differs from the
 * error read before the rebase is GitLab's failure. The same words as before are either the same
 * failure again (`REBASE_ERROR` is one constant sentence) or a read that does not show the
 * worker's write yet; the request's `sha` can lag the branch too, so a moved head is done, and an
 * unmoved one is read once more after a pause before it counts as failed.
 */

/** How long between two reads of a rebase still running, and how long to wait in all, by the clock. */
const REBASE_POLL_MS = 1_500
const REBASE_WAIT_MS = 30_000

/** Waits `ms` milliseconds; the driver's tests pass one that does not. */
export type Pause = (ms: number) => Promise<void>

export const pause: Pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** The waits and the clock of a rebase; the driver's tests pass ones that do not wait. */
export interface RebaseClock {
  readonly pause?: Pause
  readonly now?: () => number
}

const RebaseState = Schema.Struct({
  sha: Schema.NullOr(Schema.String),
  merge_error: Schema.NullOr(Schema.String),
  rebase_in_progress: Schema.optionalKey(Schema.Boolean),
})

function readState(api: GitlabApi, target: ChangeRequestTarget) {
  return api
    .rest(
      {
        path: mergeRequestPath(target.repository, target.number),
        query: { include_rebase_in_progress: true },
      },
      RebaseState,
    )
    .then((read) => onRequest(target, read))
}

type RebaseRead = Pick<typeof RebaseState.Type, 'sha' | 'merge_error'>

/** The outcome a read after the worker could not tell from a repeat of the error read before. */
const SAME_ERROR = 'same-error'

function rejected(mergeError: string | null) {
  return gitlabFailure('rejected', gitlabText(mergeError ?? ''))
}

function readFailed(read: ChangeRequestFailure) {
  return gitlabFailure(
    read.code,
    `GitLab started the rebase, and reading whether it finished failed: ${read.message}`,
  )
}

/** What a read after the worker ended says, against the read before the rebase started. */
function outcomeOf(before: RebaseRead, after: RebaseRead) {
  if (after.merge_error === null || after.sha !== before.sha) return ok(null)
  return after.merge_error === before.merge_error ? SAME_ERROR : rejected(after.merge_error)
}

export async function rebase(api: GitlabApi, target: ChangeRequestTarget, clock: RebaseClock) {
  const { pause: wait = pause, now = Date.now } = clock
  const before = await readState(api, target)
  if (!before.ok) return before
  const started = await restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/rebase`,
  })
  if (!started.ok) return started
  // A deadline, not a count of reads: each read can take seconds on its own.
  const deadline = now() + REBASE_WAIT_MS
  while (now() < deadline) {
    await wait(REBASE_POLL_MS)
    const state = await readState(api, target)
    if (!state.ok) return readFailed(state)
    if (state.value.rebase_in_progress === true) continue
    const outcome = outcomeOf(before.value, state.value)
    if (outcome !== SAME_ERROR) return outcome
    await wait(REBASE_POLL_MS)
    const again = await readState(api, target)
    if (!again.ok) return readFailed(again)
    const stayed = again.value.merge_error !== null && again.value.sha === before.value.sha
    return stayed ? rejected(again.value.merge_error) : ok(null)
  }
  // GitLab took the rebase and runs it still: a success the person must know is not finished.
  // "30 s" is REBASE_WAIT_MS.
  const running: ChangeRequestValue<null> = {
    ok: true,
    value: null,
    notice:
      'GitLab started the rebase and it was still running after 30 s. Read the merge request again to see whether it finished.',
  }
  return running
}
