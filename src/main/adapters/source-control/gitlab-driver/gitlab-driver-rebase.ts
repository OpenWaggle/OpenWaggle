import { Schema } from '@shared/schema'
import type { ChangeRequestTarget, ChangeRequestValue } from '@shared/types/change-request-driver'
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
 * A failed rebase leaves the head where it was and writes its sentence to `merge_error`
 * (MergeRequests::RebaseService, `save_message_on_model`). GitLab never clears an older
 * `merge_error` when a rebase starts, so a failure is an unchanged head with a `merge_error`; an
 * unchanged head without one is a branch that was already up to date.
 */

/** How long between two reads of a rebase still running, and how many reads at most: 30 s. */
const REBASE_POLL_MS = 1_500
const REBASE_POLLS = 20

/** Waits `ms` milliseconds; the driver's tests pass one that does not. */
export type Pause = (ms: number) => Promise<void>

export const pause: Pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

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

export async function rebase(api: GitlabApi, target: ChangeRequestTarget, wait: Pause) {
  const before = await readState(api, target)
  if (!before.ok) return before
  const started = await restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/rebase`,
  })
  if (!started.ok) return started
  for (let read = 0; read < REBASE_POLLS; read += 1) {
    await wait(REBASE_POLL_MS)
    const state = await readState(api, target)
    if (!state.ok) {
      return gitlabFailure(
        state.code,
        `GitLab started the rebase, and reading whether it finished failed: ${state.message}`,
      )
    }
    if (state.value.rebase_in_progress === true) continue
    const failed = state.value.sha === before.value.sha && state.value.merge_error !== null
    return failed ? gitlabFailure('rejected', gitlabText(state.value.merge_error ?? '')) : ok(null)
  }
  // GitLab took the rebase and runs it still: a success the person must know is not finished.
  const running: ChangeRequestValue<null> = {
    ok: true,
    value: null,
    notice:
      'GitLab started the rebase and it was still running after 30 s. Read the merge request again to see whether it finished.',
  }
  return running
}
