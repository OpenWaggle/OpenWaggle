import type { ChangeRequestFailure, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteCandidate,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import { createLogger } from '../../logger'
import { mergeRefusal } from './session-change-request-merge'
import { type AppliedWrite, applyWrite } from './change-request-page-write-calls'
import {
  confirmationOf,
  needsConfirmation,
  waitingWorkflowRuns,
} from './change-request-page-write-confirmation'
import type { ChangeRequestService } from './change-request-service'
import { type ChangeRequestUrlReadBackend, requestTarget } from './change-request-url-target'

/*
 * The Pull requests page's writes (ADR 0108). The desktop app asks for a write's candidate, asks
 * the person to confirm what cannot be undone, then has the Host apply it. The candidate of a
 * pinned or confirmed write reads the request fresh, so the dialog names the request as it is.
 * Applying it checks again, since time passed while the dialog was open: a pinned write compares
 * another fresh read with the head the person saw and passes the pin to the driver too; a close
 * or a branch deletion is checked by the driver as it writes. For a merge and
 * auto-merge the host checks it again (`expectedHeadOid`), so a push between the check and the
 * write is refused as well; a review is attached to the commit it was written on (`commitOID`),
 * so after such a push it is submitted against the older commit, not refused.
 */

type Pinned = Extract<
  ChangeRequestWrite,
  { action: 'merge' | 'enable-auto-merge' | 'submit-review' | 'approve-workflow-runs' }
>

function isPinned(write: ChangeRequestWrite): write is Pinned {
  return (
    write.action === 'merge' ||
    write.action === 'enable-auto-merge' ||
    write.action === 'submit-review' ||
    write.action === 'approve-workflow-runs'
  )
}

type WriteRefusal = Exclude<ChangeRequestWriteResult, { status: 'done' }>

const READY: ChangeRequestWriteCandidate = { status: 'ready' }

const REFUSALS: ReadonlySet<string> = new Set([
  'unsupported',
  'forbidden',
  'rejected',
  'invalid-target',
  'not-found',
])

/** A failed outcome as the page's result: a refusal the person can act on, or a failure. */
function resultOfFailure(failure: ChangeRequestFailure, headCommit: string | null = null) {
  const { code, message, attention, retryAt } = failure
  const help = attention === undefined ? {} : { attention }
  if (code === 'head-moved') {
    const moved: WriteRefusal = { status: 'head-moved', headCommit, message }
    return moved
  }
  if (REFUSALS.has(code)) {
    const refused: WriteRefusal = { status: 'refused', code, message, ...help }
    return refused
  }
  const failed: WriteRefusal = {
    status: 'failed',
    code,
    message,
    ...help,
    ...(retryAt === undefined ? {} : { retryAt }),
  }
  return failed
}

/** An approval with nothing left to approve: someone approved the runs, or they were cancelled. */
function approvalRefusal(write: Pinned, detail: ChangeRequestDetail) {
  if (write.action !== 'approve-workflow-runs') return null
  if (waitingWorkflowRuns(detail).length > 0) return null
  const refused: WriteRefusal = {
    status: 'refused',
    code: 'rejected',
    message: 'No workflow run of this head waits for approval any more.',
  }
  return refused
}

/** Why a pinned write cannot go ahead on the request as just read, or null. */
function pinRefusal(write: Pinned, detail: ChangeRequestDetail) {
  if (write.action === 'merge') {
    const refused = mergeRefusal(
      detail,
      write.method,
      write.expectedHeadCommit,
      detail.repository.provider,
    )
    if (refused === null) return null
    return resultOfFailure({ ok: false, ...refused }, detail.headCommit)
  }
  if (detail.headCommit === write.expectedHeadCommit) return approvalRefusal(write, detail)
  return resultOfFailure(
    {
      ok: false,
      code: 'head-moved',
      message: 'New commits were pushed since you read this request. Load them, then try again.',
    },
    detail.headCommit,
  )
}

/**
 * What the page says when new commits stopped a merge or auto-merge, whichever check saw them: the
 * Host's read before the write, or the host's refusal of it. A review keeps its own sentence.
 */
const HEAD_MOVED_SENTENCES: Partial<Record<ChangeRequestWrite['action'], string>> = {
  merge:
    'New commits arrived, so this was not merged. Look at them in Commits or Code, then merge again.',
  'enable-auto-merge':
    'New commits arrived, so auto-merge was not turned on. Look at them in Commits or Code, then try again.',
  'approve-workflow-runs':
    'New commits arrived, so no workflow run was approved. Look at them in Commits or Code, then approve again.',
}

function worded(write: ChangeRequestWrite, result: ChangeRequestWriteResult) {
  const sentence = HEAD_MOVED_SENTENCES[write.action]
  if (result.status !== 'head-moved' || sentence === undefined) return result
  const moved: ChangeRequestWriteResult = { ...result, message: sentence }
  return moved
}

/** The request as just read, or why the write cannot go ahead; a refusal may come with no read. */
type CheckedDetail =
  | { readonly refusal: null; readonly detail: ChangeRequestDetail }
  | { readonly refusal: WriteRefusal; readonly detail?: ChangeRequestDetail }

/**
 * The request as just read, checked against the write. A pinned or confirmed write reads it fresh
 * (they are rare): the pin is compared with the head now, and the dialog's words name it as it is.
 */
async function checkedDetail(
  service: ChangeRequestService,
  request: ChangeRequestTarget,
  write: ChangeRequestWrite,
) {
  const pinned = isPinned(write)
  const detail = await service.detail(
    request,
    pinned || needsConfirmation(write) ? { fresh: true } : {},
  )
  const checked: CheckedDetail = detail.ok
    ? { refusal: pinned ? pinRefusal(write, detail.value) : null, detail: detail.value }
    : { refusal: resultOfFailure(detail) }
  return checked
}

/** The result of a write, read back from the outcome the service answered. */
function resultOf(outcome: AppliedWrite) {
  if (!outcome.ok) return resultOfFailure(outcome)
  const result: ChangeRequestWriteResult =
    'notRerun' in outcome
      ? { status: 'done', detail: outcome.value, notRerun: outcome.notRerun }
      : { status: 'done', detail: outcome.value }
  return outcome.notice === undefined ? result : { ...result, notice: outcome.notice }
}

const logger = createLogger('change-request-page-writes')

const COULD_NOT_WRITE: WriteRefusal = {
  status: 'failed',
  code: 'unknown',
  message: 'OpenWaggle could not write to this change request.',
}

/** Runs one step against the request a URL names; nothing it does throws to the window. */
async function onRequest<T extends ChangeRequestWriteCandidate | ChangeRequestWriteResult>(
  target: LinkedChangeRequestTarget,
  backend: ChangeRequestUrlReadBackend,
  step: (service: ChangeRequestService, request: ChangeRequestTarget) => Promise<T>,
) {
  try {
    const request = await requestTarget(target, backend.access)
    if ('ok' in request) return resultOfFailure(request)
    const answered = await backend
      .service()
      .use(async (service) => ({ ok: true as const, value: await step(service, request) }))
    return answered.ok ? answered.value : resultOfFailure(answered)
  } catch (error) {
    logger.warn('Could not write to a change request for the window', { cause: String(error) })
    return COULD_NOT_WRITE
  }
}

/** How long a confirmation the Host asked for stands: the native dialog waits on the person. */
const CONFIRMATION_TTL_MS = 10 * 60_000
/** The most confirmations waiting at once; the oldest goes first. */
const MAX_PENDING_CONFIRMATIONS = 64

/**
 * The writes the Host asked the desktop app to confirm, each until it is applied once. A write
 * that must be confirmed and was not asked for here is refused: the Host cannot see the dialog,
 * but it can tell that nobody asked for one.
 */
const pendingConfirmations = new Map<string, number>()

function confirmationKey(request: ChangeRequestTarget, write: ChangeRequestWrite) {
  const { provider, host, owner, repository } = request.repository
  return JSON.stringify([provider, host, owner, repository, request.number, write])
}

function askedToConfirm(request: ChangeRequestTarget, write: ChangeRequestWrite) {
  const key = confirmationKey(request, write)
  pendingConfirmations.delete(key)
  pendingConfirmations.set(key, Date.now() + CONFIRMATION_TTL_MS)
  while (pendingConfirmations.size > MAX_PENDING_CONFIRMATIONS) {
    const oldest = pendingConfirmations.keys().next()
    if (oldest.done) break
    pendingConfirmations.delete(oldest.value)
  }
}

/** Whether the Host asked to confirm this write lately; true once, as it is used up. */
function tookConfirmation(request: ChangeRequestTarget, write: ChangeRequestWrite) {
  const key = confirmationKey(request, write)
  const expiresAt = pendingConfirmations.get(key)
  pendingConfirmations.delete(key)
  return expiresAt !== undefined && expiresAt > Date.now()
}

const NOT_CONFIRMED: WriteRefusal = {
  status: 'failed',
  code: 'unknown',
  message: 'This needs your confirmation first, so nothing was changed. Try again.',
}

/** `change-requests:write-candidate`: whether the write may go ahead, and what to confirm. */
export function changeRequestWriteCandidate(
  target: LinkedChangeRequestTarget,
  write: ChangeRequestWrite,
  backend: ChangeRequestUrlReadBackend,
) {
  return onRequest(target, backend, async (service, request) => {
    const confirm = needsConfirmation(write)
    if (!confirm && !isPinned(write)) return READY
    const checked = await checkedDetail(service, request, write)
    if (checked.refusal !== null) return worded(write, checked.refusal)
    if (!confirm) return READY
    askedToConfirm(request, write)
    const candidate: ChangeRequestWriteCandidate = {
      status: 'confirm',
      confirmation: confirmationOf(write, checked.detail, request),
    }
    return candidate
  })
}

/** `change-requests:write-confirmed`: checks the write again, then applies it. */
export function applyChangeRequestWrite(
  target: LinkedChangeRequestTarget,
  write: ChangeRequestWrite,
  backend: ChangeRequestUrlReadBackend,
) {
  return onRequest(target, backend, async (service, request) => {
    if (needsConfirmation(write) && !tookConfirmation(request, write)) return NOT_CONFIRMED
    if (isPinned(write)) {
      const checked = await checkedDetail(service, request, write)
      if (checked.refusal !== null) return worded(write, checked.refusal)
    }
    return worded(write, resultOf(await applyWrite(service, request, write)))
  })
}
