import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as NodeSocketServer from '@effect/platform-node/NodeSocketServer'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Scope from 'effect/Scope'
import type { LocalSessionSocket } from './local-session-socket'

/**
 * Listens at `endpoint` with Effect's socket server and hands each accepted Node socket to
 * `accept`. The connection owns its socket from then on; closing the returned scope stops
 * listening, destroys connections no handler took yet, and waits for the others to close. A
 * listen failure rejects with Node's own error (`EADDRINUSE`, `EACCES`), as `server.listen` did.
 */
export async function listenLocalSessionEndpoint(
  endpoint: string,
  accept: (socket: LocalSessionSocket) => void,
) {
  const scope = Effect.runSync(Scope.make())
  const listening = Effect.gen(function* () {
    const server = yield* NodeSocketServer.make({
      path: endpoint,
      exclusive: true,
      readableAll: false,
      writableAll: false,
    })
    // Effect's server adds the connection's Node socket to the handler's context.
    const handler = () =>
      Effect.map(Effect.context(), (context) =>
        Option.map(Context.getOption(context, NodeSocket.NetSocket), accept),
      )
    yield* server.run(handler).pipe(Effect.forkIn(scope))
  }).pipe(
    Scope.provide(scope),
    Effect.mapError((error) => error.reason.cause),
  )
  try {
    await Effect.runPromise(listening)
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    throw error
  }
  return { close: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
}

export function nextEventLoopTurn() {
  return new Promise<void>((resolve) => setImmediate(resolve))
}
