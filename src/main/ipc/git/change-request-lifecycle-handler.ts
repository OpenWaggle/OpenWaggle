import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { sourceControlAttentionSchema } from '@shared/schemas/source-control'
import { WorkingPath } from '@shared/types/brand'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import type {
  ChangeRequestMergeCandidate,
  ChangeRequestMergeCandidateResult,
  MergeChangeRequestPayload,
} from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../../application/gui-session-command'
import { invokeConfiguredHostUi } from '../../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox } from '../../desktop-ui'
import type { IpcInvocation } from '../../ports/desktop-shell/ipc-transport'
import { decodeSessionMergeArguments } from '../../services/source-control/session-request-arguments'
import { hostHandle, RelayedHostResult, relayingHandle } from '../typed-ipc'

const candidateResultSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    candidate: Schema.Struct({
      provider: Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
      account: Schema.NullOr(Schema.String),
      title: Schema.String,
      headRef: Schema.String,
      baseRef: Schema.String,
    }),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    code: Schema.Literals([
      'cli-missing',
      'not-authenticated',
      'no-change-request',
      'cancelled',
      'invalid-target',
      'unknown',
    ]),
    message: Schema.String,
    attention: Schema.optionalKey(sourceControlAttentionSchema),
  }),
])

export function mergeConfirmationDetail(
  candidate: ChangeRequestMergeCandidate,
  payload: MergeChangeRequestPayload,
) {
  const account = candidate.account ? `\nAs: @${candidate.account}` : ''
  return `${candidate.headRef} → ${candidate.baseRef}\n\nMethod: ${payload.method}\nHead: ${payload.expectedHeadCommit}${account}`
}

async function askMergeConfirmation(
  event: IpcInvocation,
  candidate: ChangeRequestMergeCandidate,
  payload: MergeChangeRequestPayload,
) {
  const label = getChangeRequestTerminology(candidate.provider).singular
  const ownerWindow = browserWindowFromWebContents(event.sender)
  const confirmation = await showMessageBox(ownerWindow, {
    type: 'warning',
    title: `Merge ${label}`,
    message: `Merge "${candidate.title}"?`,
    detail: mergeConfirmationDetail(candidate, payload),
    buttons: ['Cancel', `Merge ${label}`],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return confirmation.response === 1
}

/** The Session Host validates and merges; only the confirmation dialog belongs to the window. */
function mergeEffect(
  event: IpcInvocation,
  rawSessionId: unknown,
  rawPath: unknown,
  rawPayload: unknown,
) {
  return Effect.gen(function* () {
    const { sessionId, workingPath, payload } = decodeSessionMergeArguments(
      rawSessionId,
      rawPath,
      rawPayload,
    )
    const remoteCandidate = yield* Effect.promise(() =>
      invokeConfiguredHostUi('git:change-request:merge-candidate', [
        sessionId,
        WorkingPath(workingPath),
        payload,
      ]),
    )
    if (!remoteCandidate.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    const candidate: ChangeRequestMergeCandidateResult = decodeUnknownOrThrow(
      candidateResultSchema,
      remoteCandidate.result,
    )
    if (!candidate.ok) return candidate
    const confirmed = yield* Effect.promise(() =>
      askMergeConfirmation(event, candidate.candidate, payload),
    )
    if (!confirmed) return { ok: false, code: 'cancelled', message: 'Merge cancelled.' } as const
    const remoteMerge = yield* Effect.promise(() =>
      invokeConfiguredHostUi('git:change-request:merge-confirmed', [
        sessionId,
        WorkingPath(workingPath),
        payload,
      ]),
    )
    if (!remoteMerge.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    return new RelayedHostResult(remoteMerge.result)
  })
}

export function registerGitChangeRequestLifecycleHandlers() {
  hostHandle('git:change-request:panel')
  relayingHandle('git:change-request:merge', (event, sessionId, path, payload) =>
    mergeEffect(event, sessionId, path, payload),
  )
}
