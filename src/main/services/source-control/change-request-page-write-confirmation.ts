import { matchBy } from '@openwaggle/ts-match'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import {
  CONFIRMED_CHANGE_REQUEST_WRITES,
  type ChangeRequestWrite,
  type ChangeRequestWriteConfirmation,
} from '@shared/types/change-request-write'

/*
 * What the desktop app's native confirmation says before a write that cannot be undone (ADR 0108):
 * a merge, closing a request, deleting its branch, approving workflow runs that then run a
 * contributor's code. The Host writes the words from a fresh read,
 * so the dialog names the request and the head the person is about to act on.
 */

const SHORT_SHA = 7

type Confirmed = Extract<
  ChangeRequestWrite,
  { action: (typeof CONFIRMED_CHANGE_REQUEST_WRITES)[number] }
>

export function needsConfirmation(write: ChangeRequestWrite): write is Confirmed {
  return CONFIRMED_CHANGE_REQUEST_WRITES.some((action) => action === write.action)
}

/** The head's runs that wait for a maintainer's approval, as the fresh read lists them. */
export function waitingWorkflowRuns(detail: ChangeRequestDetail) {
  return detail.checks.flatMap((check) =>
    check.status === 'pending' && check.waitingOn?.kind === 'workflow-approval'
      ? [{ name: check.name, author: check.waitingOn.author }]
      : [],
  )
}

/** Whose code an approved run runs: the run's author, else the fork's owner or the request's. */
function contributorOf(detail: ChangeRequestDetail) {
  const named = waitingWorkflowRuns(detail).find((run) => run.author !== null)?.author
  return named ?? detail.headOwner ?? detail.author ?? 'the contributor'
}

function approvalDetail(detail: ChangeRequestDetail, name: string, head: string) {
  const runs = waitingWorkflowRuns(detail)
  const who = contributorOf(detail)
  // A fork's owner can be an organisation, so a fork's code is named by the fork, not a pusher.
  const code =
    detail.crossRepository === true
      ? `code from ${who}'s fork (${who}:${detail.headRef})`
      : `code that ${who} pushed`
  const listed = runs.map((run) => `- ${run.name}`).join('\n')
  return [
    `${name}\nHead: ${head}`,
    `${runs.length === 1 ? 'This workflow' : 'These workflows'} will run ${code}, with this repository's GitHub Actions. Read the changes before you approve.`,
    listed,
  ].join('\n\n')
}

/** "pull request" or "merge request", as the request's host calls it. */
function noun(request: ChangeRequestTarget) {
  return request.repository.provider === 'gitlab' ? 'merge request' : 'pull request'
}

export function confirmationOf(
  write: Confirmed,
  detail: ChangeRequestDetail,
  request: ChangeRequestTarget,
) {
  const kind = noun(request)
  const { owner, repository } = request.repository
  const name = `${owner}/${repository}#${String(request.number)}`
  const head = detail.headCommit?.slice(0, SHORT_SHA) ?? 'unknown'
  return matchBy(write, 'action')
    .returnType<ChangeRequestWriteConfirmation>()
    .with('merge', ({ method }) => ({
      title: `Merge ${kind}`,
      message: `Merge "${detail.title}"?`,
      detail: `${name}\n${detail.headRef} → ${detail.baseRef}\n\nMethod: ${method}\nHead: ${head}`,
      confirmLabel: `Merge ${kind}`,
    }))
    .with('close', () => ({
      title: `Close ${kind}`,
      message: `Close "${detail.title}" without merging?`,
      detail: `${name}\n\nYou can reopen it later.`,
      confirmLabel: `Close ${kind}`,
    }))
    .with('approve-workflow-runs', () => {
      const count = waitingWorkflowRuns(detail).length
      return {
        title: 'Approve and run workflows',
        message: `Run ${count === 1 ? '1 workflow' : `${String(count)} workflows`} on code from ${contributorOf(detail)}?`,
        detail: approvalDetail(detail, name, head),
        confirmLabel: 'Approve and run',
      }
    })
    .with('delete-branch', () => ({
      title: 'Delete branch',
      message: `Delete the branch "${detail.headRef}"?`,
      detail: `${name}\n\nCommits that are only on this branch can be lost.`,
      confirmLabel: 'Delete branch',
    }))
    .exhaustive()
}
