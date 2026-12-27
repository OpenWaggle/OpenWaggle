import { Schema } from '@shared/schema'
import type { OpenChangeRequestPayload } from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestRepositoryTarget,
  ChangeRequestValue,
} from '@shared/types/change-request-driver'
import {
  alreadyOpen,
  createMayHaveOpened,
  invalidSegmentName,
} from '../change-request-driver-support'
import { driverFailure } from '../github-driver/github-driver-failure'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { ok, repoPath, type SourceSession } from './source-driver-context'
import { pullUrl } from './source-driver-pull'
import { isHeld } from './source-driver-schemas'
import { findForBranch, readDefaultBranch, readSummary } from './source-driver-reads'

/*
 * Opening a pull request from a branch of the repository. Source documents no way to name a
 * fork's branch as the head, so a head in another repository is refused before anything is sent.
 * A create that failed in a way that may still have left the request open (a lost answer, or a
 * refusal that says it exists) looks for the open request of that head and base, and answers it,
 * saying it was already open, when it is there. The create body and its answer, `{ number,
 * moderation, visibility, htmlUrl, … }` with 201, were read live on 27 Dec 2026 (ADR 0109).
 */

const CreatedSchema = Schema.Struct({
  number: Schema.Number,
  moderation: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

function isFork(target: ChangeRequestRepositoryTarget, payload: OpenChangeRequestPayload) {
  const { owner, repository } = target.repository
  const ownName = `${owner}/${repository}`.toLowerCase()
  const headOwner = payload.headOwner?.toLowerCase()
  const headRepository = payload.headRepository?.toLowerCase()
  return (
    (headOwner !== undefined && headOwner !== owner.toLowerCase()) ||
    (headRepository !== undefined && headRepository !== ownName)
  )
}

/**
 * Source's refusal of a create for a head and base whose request is open (422, read live on
 * 27 Dec 2026): `{ error: "Pull request #6 already tracks qa/conversation → main", existing: 6 }`.
 */
const ALREADY_TRACKS = /\bPull request #\d+ already tracks\b/u

async function existingRequest(
  session: SourceSession,
  target: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
  base: string,
  failure: ChangeRequestFailure,
) {
  const tracked = failure.code === 'rejected' && ALREADY_TRACKS.test(failure.message)
  if (!tracked && !createMayHaveOpened(failure)) return failure
  const found = await findForBranch(session, target, payload.headRef)
  if (!found.ok || found.value.state === 'closed' || found.value.state === 'merged') return failure
  if (found.value.baseRef !== base) return failure
  const answer = alreadyOpen(found, failure)
  // A draft was asked for: say so when the request found is open for review instead.
  if (payload.draft !== true || found.value.state === 'draft') return answer
  const notice = `${answer.notice ?? ''} It is open for review, not a draft.`.trim()
  return { ...answer, notice }
}

function invalidBranches(payload: OpenChangeRequestPayload) {
  const base = payload.baseRef
  return (
    invalidSegmentName('branch', payload.headRef) ??
    (base === undefined ? null : invalidSegmentName('branch', base))
  )
}

/** Opens a pull request; `payload.draft` opens it as a draft. */
export async function createPullRequest(
  session: SourceSession,
  given: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
) {
  const repository = payload.targetRepository ?? given.repository
  if (repository.host !== given.repository.host) {
    return driverFailure('invalid-target', 'The approved base repository is on another host.')
  }
  const target: ChangeRequestRepositoryTarget = { ...given, repository }
  if (isFork(target, payload)) {
    return driverFailure(
      'unsupported',
      'OpenWaggle cannot open a TanStack Source pull request from a fork yet. Open it on TanStack Source.',
    )
  }
  const invalid = invalidBranches(payload)
  if (invalid !== null) return invalid
  const base =
    payload.baseRef === undefined ? await readDefaultBranch(session, target) : ok(payload.baseRef)
  if (!base.ok) return base
  const baseRef = base.value
  const created = await session.json({
    method: 'POST',
    path: `${repoPath(repository)}/pulls`,
    body: {
      title: payload.title,
      head: payload.headRef,
      base: baseRef,
      ...(payload.body === undefined ? {} : { body: payload.body }),
      ...(payload.draft === true ? { draft: true } : {}),
    },
    schema: CreatedSchema,
  })
  if (!created.ok) return existingRequest(session, target, payload, baseRef, created)
  const number = created.value.number
  const opened = { ...target, number }
  // Source opened it: a read afterwards that fails, or throws, does not undo that.
  const summary = await readSummary(session, opened).catch(() => null)
  const read = summary?.ok === true
  const answer: ChangeRequestValue<ChangeRequestSummary> = {
    ok: true,
    value: read ? summary.value : openedSummary(repository, number, payload, baseRef),
  }
  const held = isHeld(created.value) || (!read && session.pulls.held(opened) === true)
  if (!held) return answer
  const notice = `TanStack Source holds pull request #${number} for a maintainer to review. No one else sees it until a maintainer lets it through.`
  return { ...answer, notice }
}

/** What a create knows of the request it opened, when the request cannot be read back. */
function openedSummary(
  repository: ChangeRequestSummary['repository'],
  number: number,
  payload: OpenChangeRequestPayload,
  baseRef: string,
) {
  const opened: ChangeRequestSummary = {
    repository,
    number,
    title: payload.title,
    url: pullUrl(repository, number),
    baseRef,
    headRef: payload.headRef,
    state: payload.draft === true ? 'draft' : 'open',
    headCommit: null,
    author: null,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    updatedAt: null,
  }
  return opened
}
