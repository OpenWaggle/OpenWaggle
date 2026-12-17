/**
 * The Node HTTP server factory Effect's `NodeHttpServer` takes (ADR 0089): its `make` and `layer`
 * accept only a `LazyArg<http.Server>`, so this folder is the one place main code imports
 * `node:http`. The MCP SDK's Node handler reads Node's request and writes Node's response;
 * Effect's `NodeHttpServerRequest` hands both over, typed for HTTP/1 or HTTP/2, and
 * {@link http1Exchange} narrows them to the HTTP/1 pair the server below makes.
 */
import { createServer, IncomingMessage, ServerResponse } from 'node:http'

export type NodeIncomingMessage = IncomingMessage
export type NodeServerResponse = ServerResponse

export function createNodeHttpServer() {
  return createServer()
}

/** The request and response as HTTP/1 objects; a server from {@link createNodeHttpServer} makes only those. */
export function http1Exchange(request: unknown, response: unknown) {
  if (!(request instanceof IncomingMessage) || !(response instanceof ServerResponse)) {
    throw new Error('The loopback HTTP server answers HTTP/1 requests only.')
  }
  return { request, response }
}
