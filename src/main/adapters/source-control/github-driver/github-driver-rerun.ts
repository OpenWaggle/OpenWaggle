import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestCheckRerun } from '@shared/types/change-request-hosted'
import type { ChangeRequestCheckSelection } from '../../../ports/change-request-driver'
import type { GithubCheck } from './github-driver-check-contexts'
import { readGithubChecks, selectChecks } from './github-driver-checks'
import { ACCOUNT_FAILURES } from '../change-request-driver-support'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import { IgnoredBody } from './github-driver-schemas'
import { WAITING_RUN_NOTE } from './github-driver-workflow-runs'

/*
 * Re-runs of GitHub Actions jobs. Selected jobs that failed are re-run as their workflow run's
 * failed jobs, one request per run; a selected job that did not fail is re-run on its own. A check
 * GitHub cannot re-run from here answers why instead of failing the call.
 */

const FAILED = new Set(['failed', 'cancelled'])

function answer(checkId: string, rerun: boolean, detail: string | null) {
  const value: ChangeRequestCheckRerun = { checkId, rerun, detail }
  return value
}

/** Why a check cannot be re-run here, or null when it can. */
function notRerunnable(entry: GithubCheck) {
  if (entry.kind === 'status') {
    return 'A commit status is set by an outside service; re-run it there.'
  }
  if (entry.kind === 'workflow-run') return WAITING_RUN_NOTE
  if (!entry.actions || entry.workflowRunId === null || entry.checkRunId === null) {
    return 'This check did not run on GitHub Actions; re-run it from its own page.'
  }
  return null
}

async function post(session: GithubSession, path: string) {
  return session.rest({ method: 'POST', path, schema: IgnoredBody })
}

async function rerunRun(
  session: GithubSession,
  target: ChangeRequestTarget,
  runId: number,
  entries: readonly GithubCheck[],
) {
  const answers: ChangeRequestCheckRerun[] = []
  const failed = entries.filter((entry) => FAILED.has(entry.check.status))
  if (failed.length > 0) {
    const reply = await post(
      session,
      `${repoPath(target.repository)}/actions/runs/${runId}/rerun-failed-jobs`,
    )
    if (!reply.ok && ACCOUNT_FAILURES.has(reply.code)) return reply
    for (const entry of entries) {
      const isFailed = FAILED.has(entry.check.status)
      if (!isFailed) {
        answers.push(
          answer(
            entry.check.id,
            false,
            'GitHub re-ran the failed jobs of this workflow run; this job did not fail.',
          ),
        )
        continue
      }
      answers.push(answer(entry.check.id, reply.ok, reply.ok ? null : reply.message))
    }
    return ok(answers)
  }
  for (const entry of entries) {
    if (entry.check.status === 'pending') {
      answers.push(answer(entry.check.id, false, 'The job is still running.'))
      continue
    }
    const reply = await post(
      session,
      `${repoPath(target.repository)}/actions/jobs/${entry.checkRunId}/rerun`,
    )
    if (!reply.ok && ACCOUNT_FAILURES.has(reply.code)) return reply
    answers.push(answer(entry.check.id, reply.ok, reply.ok ? null : reply.message))
  }
  return ok(answers)
}

export async function rerunChecks(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckSelection,
) {
  const read = await readGithubChecks(session, target)
  if (!read.ok) return read
  const selected = selectChecks(read.value, input.checkIds)
  if (!selected.ok) return selected
  const answers = new Map<string, ChangeRequestCheckRerun>()
  const runs = new Map<number, GithubCheck[]>()
  for (const entry of selected.value) {
    const reason = notRerunnable(entry)
    if (reason !== null || entry.workflowRunId === null) {
      answers.set(entry.check.id, answer(entry.check.id, false, reason))
      continue
    }
    runs.set(entry.workflowRunId, [...(runs.get(entry.workflowRunId) ?? []), entry])
  }
  for (const [runId, entries] of runs) {
    const rerun = await rerunRun(session, target, runId, entries)
    if (!rerun.ok) return rerun
    for (const value of rerun.value) answers.set(value.checkId, value)
  }
  const ordered = input.checkIds.flatMap((id) => {
    const value = answers.get(id)
    return value === undefined ? [] : [value]
  })
  const outcome: ChangeRequestOutcome<readonly ChangeRequestCheckRerun[]> = ok(ordered)
  return outcome
}
