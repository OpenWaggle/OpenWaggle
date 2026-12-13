import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'
import { unusedGitSessionStore } from './git-host-test-services'

/**
 * Sends one Git Host UI request as the desktop app does, with the signal its connection aborts
 * when it closes. The store provides what Git work no Session owns uses; the dispatcher's type
 * names every Host service.
 */
export function sendGitRequest(channel: string, args: readonly unknown[], signal?: AbortSignal) {
  const request = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
    ...(signal ? { signal } : {}),
    request: {
      contractVersion: 1,
      requestId: `request-${channel}`,
      channel: fromAny(channel),
      args: args.map((value) => ({ kind: 'value' as const, value: fromAny(value) })),
    },
  }).pipe(Effect.provide(unusedGitSessionStore()))
  return Effect.runPromise(fromAny<Effect.Effect<unknown>, typeof request>(request))
}

/** Sends a request, aborts its connection once `started` resolves, and settles either way. */
export async function abortWhen(
  channel: string,
  args: readonly unknown[],
  started: () => Promise<unknown>,
) {
  const connection = new AbortController()
  const sent = sendGitRequest(channel, args, connection.signal).then(
    (value) => ({ settled: 'answered' as const, value }),
    (error: unknown) => ({ settled: 'aborted' as const, error }),
  )
  await started()
  connection.abort(new Error('The desktop app closed its connection.'))
  return sent
}
