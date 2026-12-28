import {
  CONFIRMED_CHANGE_REQUEST_WRITES,
  type ChangeRequestWrite,
  type ChangeRequestWriteCandidate,
  type ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../application/gui-session-command'
import { invokeConfiguredHostUi } from '../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox } from '../desktop-ui'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import { RelayedHostResult, relayingHandle } from './typed-ipc'

/*
 * The Pull requests page's writes (ADR 0108). The person is the actor, so there is no approval
 * card: the Host checks the write against a fresh read and says whether it needs the person's
 * confirmation, which this process asks with a native dialog that starts on Cancel. The Host then
 * writes, checking a pinned write against another fresh read first. Only this process shows
 * the dialog, so a window cannot skip it. A merge, a close, a branch deletion or an approval of
 * workflow runs that the Host does not ask to confirm is refused, not written.
 */

const UNCONFIRMED: ChangeRequestWriteResult = {
  status: 'failed',
  code: 'unknown',
  message: 'OpenWaggle could not ask you to confirm this, so nothing was changed. Try again.',
}

function mustConfirm(write: ChangeRequestWrite) {
  return CONFIRMED_CHANGE_REQUEST_WRITES.some((action) => action === write.action)
}

function isCandidate(value: unknown): value is ChangeRequestWriteCandidate {
  return typeof value === 'object' && value !== null && 'status' in value
}

async function confirmed(event: IpcInvocation, candidate: ChangeRequestWriteCandidate) {
  if (candidate.status !== 'confirm') return true
  const { title, message, detail, confirmLabel } = candidate.confirmation
  const answer = await showMessageBox(browserWindowFromWebContents(event.sender), {
    type: 'warning',
    title,
    message,
    detail,
    buttons: ['Cancel', confirmLabel],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return answer.response === 1
}

function writeEffect(
  event: IpcInvocation,
  target: LinkedChangeRequestTarget,
  write: ChangeRequestWrite,
) {
  return Effect.gen(function* () {
    const asked = yield* Effect.promise(() =>
      invokeConfiguredHostUi('change-requests:write-candidate', [target, write]),
    )
    if (!asked.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    const candidate = asked.result
    if (!isCandidate(candidate)) return new RelayedHostResult(candidate)
    if (candidate.status !== 'ready' && candidate.status !== 'confirm') {
      return new RelayedHostResult(candidate)
    }
    if (mustConfirm(write) && candidate.status !== 'confirm') return UNCONFIRMED
    if (!(yield* Effect.promise(() => confirmed(event, candidate)))) {
      return { status: 'cancelled', message: 'Nothing was changed.' } as const
    }
    const applied = yield* Effect.promise(() =>
      invokeConfiguredHostUi('change-requests:write-confirmed', [target, write]),
    )
    if (!applied.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    return new RelayedHostResult(applied.result)
  })
}

export function registerChangeRequestPageWriteHandler() {
  relayingHandle('change-requests:write', (event, target, write) =>
    writeEffect(event, target, write),
  )
}
