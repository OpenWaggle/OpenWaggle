import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer'
import * as NodeHttpServerRequest from '@effect/platform-node/NodeHttpServerRequest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { HttpServerRequest } from 'effect/http/HttpServerRequest'
import * as HttpServerResponse from 'effect/http/HttpServerResponse'
import * as Scope from 'effect/Scope'
import {
  createNodeHttpServer,
  http1Exchange,
  type NodeIncomingMessage,
  type NodeServerResponse,
} from './node-http-server'

/**
 * Serves `listener` at `address` through Effect's Node HTTP server. The listener answers on Node's
 * response itself (the MCP SDK writes streamed responses there), so each request's effect waits
 * until that response closes and Effect writes nothing more. A listen failure rejects with Node's
 * own error (`EADDRINUSE`).
 */
export async function serveNodeHttpListener(
  address: { readonly port: number; readonly host: string },
  listener: (request: NodeIncomingMessage, response: NodeServerResponse) => void,
) {
  const scope = Effect.runSync(Scope.make())
  const answerByNode = Effect.gen(function* () {
    const request = yield* HttpServerRequest
    return yield* Effect.callback<HttpServerResponse.HttpServerResponse>((resume) => {
      const exchange = http1Exchange(
        NodeHttpServerRequest.toIncomingMessage(request),
        NodeHttpServerRequest.toServerResponse(request),
      )
      const done = () => resume(Effect.succeed(HttpServerResponse.empty()))
      exchange.response.once('close', done)
      listener(exchange.request, exchange.response)
      return Effect.sync(() => exchange.response.off('close', done))
    })
  })
  const serving = Effect.gen(function* () {
    const server = yield* NodeHttpServer.make(createNodeHttpServer, {
      port: address.port,
      host: address.host,
      // Close at once: the SDK's handler closes its own streams.
      disablePreemptiveShutdown: true,
    })
    yield* server.serve(answerByNode)
    return server.address
  }).pipe(
    Scope.provide(scope),
    Effect.mapError((error) => error.cause),
  )
  try {
    const bound = await Effect.runPromise(serving)
    if (!('port' in bound)) {
      throw new Error('Loopback MCP server did not expose a TCP address.')
    }
    return { port: bound.port, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    throw error
  }
}
