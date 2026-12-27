import { matchBy } from '@openwaggle/ts-match'
import { Schema } from '@shared/schema'
import type {
  ChangeRequestActionInput,
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { JsonValue } from '@shared/types/json'
import { driverFailure } from '../github-driver/github-driver-failure'
import { HTTP_CONFLICT, type SourceApiFailure } from './source-api-failure'
import type { SourceMethod } from './source-api-client'
import { ok, type SourceSession } from './source-driver-context'
import { headMoved } from './source-driver-conversation'
import { pullPath, readDetail, readPull } from './source-driver-reads'

/*
 * Lifecycle actions. A merge reads the head first and is refused before Source is asked when
 * the head moved; Source pins it too (`sha`), and its 409 for a head that moved between the two
 * calls answers `head-moved`. After an action the request is read again; when that read fails
 * the action still answers success, with no detail.
 *
 * Turning auto-merge on is off: Source's `PUT /pulls/{n}/auto-merge` takes no head, so commits
 * pushed after it is turned on would merge unseen, which the contract's pin forbids; a head check
 * just before the call is not a pin. Turning it off (`DELETE`) is on: it needs no pin, and a person
 * who turned it on on the website can stop it here. Deleting a branch is off: Source deletes one
 * only as part of a merge (`delete_branch`), the contract's merge has no such field, and no
 * documented route deletes a branch or ref on its own.
 */

interface SourceAction {
  readonly method: SourceMethod
  readonly path: string
  readonly body?: JsonValue
  readonly refusal?: (failure: SourceApiFailure) => ChangeRequestFailure | null
}

/**
 * The request's detail after an action Source applied, or null when it cannot be read now. A read
 * that throws answers null too: the action happened, and must not be reported as failed.
 */
async function detailAfterWrite(session: SourceSession, target: ChangeRequestTarget) {
  const detail = await readDetail(session, target).catch(() => null)
  const outcome: ChangeRequestOutcome<ChangeRequestDetail | null> = ok(
    detail?.ok === true ? detail.value : null,
  )
  return outcome
}

async function merge(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: Extract<ChangeRequestActionInput, { readonly action: 'merge' }>,
) {
  const pull = await readPull(session, target)
  if (!pull.ok) return pull
  if (pull.value.headSha !== input.expectedHeadCommit) {
    return headMoved(input.expectedHeadCommit, pull.value.headSha)
  }
  const action: SourceAction = {
    method: 'PUT',
    path: `${pullPath(target)}/merge`,
    body: { merge_method: input.method, sha: input.expectedHeadCommit },
    refusal: (failure) =>
      failure.status === HTTP_CONFLICT ? headMoved(input.expectedHeadCommit, null) : null,
  }
  return ok(action)
}

/**
 * Brings the head up to date with the base, pinned to the head it read. Source answers a
 * conflict with 409, which is a refusal, not a moved head.
 */
async function updateBranch(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: Extract<ChangeRequestActionInput, { readonly action: 'update-branch' }>,
) {
  const pull = await readPull(session, target)
  if (!pull.ok) return pull
  const action: SourceAction = {
    method: 'POST',
    path: `${pullPath(target)}/update-branch`,
    body: {
      rebase: input.method === 'rebase',
      ...(pull.value.headSha === null ? {} : { sha: pull.value.headSha }),
    },
  }
  return ok(action)
}

async function actionFor(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestActionInput,
) {
  const path = pullPath(target)
  const plain = (method: SourceMethod, at: string, body?: JsonValue) =>
    ok<SourceAction>({ method, path: at, ...(body === undefined ? {} : { body }) })
  return (
    matchBy(input, 'action')
      .returnType<
        Promise<ChangeRequestOutcome<SourceAction>> | ChangeRequestOutcome<SourceAction>
      >()
      .with('merge', (value) => merge(session, target, value))
      .with('update-branch', (value) => updateBranch(session, target, value))
      .with('ready', () => plain('PUT', `${path}/ready`))
      .with('draft', () => plain('DELETE', `${path}/ready`))
      .with('close', () => plain('PATCH', path, { state: 'closed' }))
      .with('reopen', () => plain('PATCH', path, { state: 'open' }))
      // Turning auto-merge off needs no pin: it only takes away a merge that was coming.
      .with('disable-auto-merge', () => plain('DELETE', `${path}/auto-merge`))
      .with('enable-auto-merge', () =>
        driverFailure(
          'unsupported',
          'TanStack Source cannot pin auto-merge to the reviewed head, so OpenWaggle does not turn it on. Turn it on on TanStack Source.',
        ),
      )
      .with('delete-branch', () =>
        driverFailure(
          'unsupported',
          'TanStack Source has no documented way to delete a branch on its own. It deletes the head branch after a merge when the repository is set to.',
        ),
      )
      .exhaustive()
  )
}

export async function runAction(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestActionInput,
) {
  const action = await actionFor(session, target, input)
  if (!action.ok) return action
  const sent = await session.json({ ...action.value, schema: Schema.Unknown })
  if (!sent.ok) return sent
  return detailAfterWrite(session, target)
}
