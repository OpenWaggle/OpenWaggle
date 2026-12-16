import type { McpServerFactory } from '@modelcontextprotocol/server'
import type {
  NodeIncomingMessage,
  NodeServerResponse,
} from './adapters/http-server/node-http-server'
import { loadHttpServer } from './adapters/http-server/http-server'
import { constantTimeEqual, sha256 } from './adapters/platform/hashing'
import { mcpNodeRequestLike } from './mcp-node-request-like'
import {
  McpHttpRequestBodyCapacityError,
  type McpHttpRequestBodyOptions,
  McpHttpRequestBodyTimeoutError,
  McpHttpRequestBodyTooLargeError,
  makeMcpHttpRequestBodyAdmission,
  readMcpHttpRequestBody,
  resolveMcpHttpRequestBodyPolicy,
} from './mcp-server-http-request-body'
import { loadMcpServerSdk } from './mcp-server-sdk/mcp-server-sdk'
import type { McpServerSdk } from './mcp-server-sdk/mcp-server-sdk-module'

const LOOPBACK_HOST = '127.0.0.1'
const MCP_PATH = '/mcp'
const MIN_BEARER_TOKEN_BYTES = 32
const MAX_TCP_PORT = 65_535
const HTTP_BAD_REQUEST = 400
const HTTP_NOT_FOUND = 404
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_PAYLOAD_TOO_LARGE = 413
const HTTP_REQUEST_TIMEOUT = 408
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_INTERNAL_SERVER_ERROR = 500

function digest(value: string) {
  return sha256(value, 'hex')
}

function authorized(request: Request, expectedDigest: string) {
  return authorizedHeader(request.headers.get('authorization') ?? undefined, expectedDigest)
}

function authorizedHeader(header: string | undefined, expectedDigest: string) {
  if (!header?.startsWith('Bearer ')) return false
  return constantTimeEqual(digest(header.slice('Bearer '.length)), expectedDigest)
}

function firstHeaderValue(value: string | string[] | undefined) {
  if (typeof value === 'string') return value
  return value?.[0]
}

function requestPath(request: NodeIncomingMessage) {
  try {
    return new URL(request.url ?? '/', 'http://localhost').pathname
  } catch {
    return undefined
  }
}

function rejectRawRequest(
  request: NodeIncomingMessage,
  response: NodeServerResponse,
  status: number,
  message: string,
  headers: Readonly<Record<string, string>> = {},
) {
  response.shouldKeepAlive = false
  response.writeHead(status, {
    Connection: 'close',
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers,
  })
  response.end(message, () => request.destroy())
}

function validateRawRequest(
  sdk: McpServerSdk,
  request: NodeIncomingMessage,
  response: NodeServerResponse,
  expectedDigest: string,
  maxRequestBodyBytes: number,
) {
  const path = requestPath(request)
  if (path === undefined) {
    rejectRawRequest(request, response, HTTP_BAD_REQUEST, 'Invalid request target.')
    return undefined
  }
  if (path !== MCP_PATH) {
    rejectRawRequest(request, response, HTTP_NOT_FOUND, 'Not found.')
    return undefined
  }

  const host = sdk.validateHostHeader(
    firstHeaderValue(request.headers.host),
    sdk.localhostAllowedHostnames(),
  )
  if (!host.ok) {
    rejectRawRequest(request, response, HTTP_FORBIDDEN, host.message)
    return undefined
  }

  const origin = sdk.validateOriginHeader(
    firstHeaderValue(request.headers.origin),
    sdk.localhostAllowedOrigins(),
  )
  if (!origin.ok) {
    rejectRawRequest(request, response, HTTP_FORBIDDEN, origin.message)
    return undefined
  }

  if (!authorizedHeader(firstHeaderValue(request.headers.authorization), expectedDigest)) {
    rejectRawRequest(request, response, HTTP_UNAUTHORIZED, 'Bearer authentication required.', {
      'WWW-Authenticate': 'Bearer',
    })
    return undefined
  }

  const contentLength = firstHeaderValue(request.headers['content-length'])
  if (contentLength !== undefined) {
    if (!/^\d+$/.test(contentLength)) {
      rejectRawRequest(request, response, HTTP_BAD_REQUEST, 'Invalid Content-Length header.')
      return undefined
    }
    if (Number(contentLength) > maxRequestBodyBytes) {
      rejectRawRequest(request, response, HTTP_PAYLOAD_TOO_LARGE, 'Request body is too large.')
      return undefined
    }
    return { declaredBodyBytes: Number(contentLength) }
  }
  return {}
}

function respondToRequestFailure(
  request: NodeIncomingMessage,
  response: NodeServerResponse,
  error: unknown,
  onerror?: (error: Error) => void,
) {
  if (error instanceof McpHttpRequestBodyTooLargeError) {
    rejectRawRequest(request, response, HTTP_PAYLOAD_TOO_LARGE, 'Request body is too large.')
    return
  }
  if (error instanceof McpHttpRequestBodyCapacityError) {
    rejectRawRequest(
      request,
      response,
      HTTP_TOO_MANY_REQUESTS,
      'Loopback MCP request capacity is exhausted.',
      { 'Retry-After': '1' },
    )
    return
  }
  if (error instanceof McpHttpRequestBodyTimeoutError) {
    rejectRawRequest(
      request,
      response,
      HTTP_REQUEST_TIMEOUT,
      'Request body read deadline exceeded.',
    )
    return
  }
  onerror?.(error instanceof Error ? error : new Error(String(error)))
  if (!response.headersSent) response.writeHead(HTTP_INTERNAL_SERVER_ERROR)
  response.end('Internal server error.')
}

function makeLoopbackRequestListener(input: {
  readonly sdk: McpServerSdk
  readonly expectedDigest: string
  readonly nodeHandler: ReturnType<McpServerSdk['toNodeHandler']>
  readonly bodyPolicy: ReturnType<typeof resolveMcpHttpRequestBodyPolicy>
  readonly onerror?: (error: Error) => void
}) {
  const bodyAdmission = makeMcpHttpRequestBodyAdmission({
    maxConcurrentBodies: input.bodyPolicy.maxConcurrentBodies,
    maxAggregateBytes: input.bodyPolicy.maxAggregateBytes,
  })
  return (request: NodeIncomingMessage, response: NodeServerResponse) => {
    const validated = validateRawRequest(
      input.sdk,
      request,
      response,
      input.expectedDigest,
      input.bodyPolicy.maxRequestBodyBytes,
    )
    if (!validated) return
    const method = (request.method ?? 'GET').toUpperCase()
    if (method === 'GET' || method === 'HEAD') {
      void Promise.resolve()
        .then(() => input.nodeHandler(mcpNodeRequestLike(request), response, undefined))
        .catch((error: unknown) => respondToRequestFailure(request, response, error, input.onerror))
      return
    }
    const admission = bodyAdmission.acquire(validated.declaredBodyBytes)
    if (!admission.accepted) {
      rejectRawRequest(
        request,
        response,
        HTTP_TOO_MANY_REQUESTS,
        'Loopback MCP request capacity is exhausted.',
        { 'Retry-After': '1' },
      )
      return
    }
    response.once('finish', admission.lease.release)
    response.once('close', admission.lease.release)
    void readMcpHttpRequestBody({
      request,
      maxRequestBodyBytes: input.bodyPolicy.maxRequestBodyBytes,
      timeoutMs: input.bodyPolicy.timeoutMs,
      retainChunk: admission.lease.retainChunk,
    })
      .then((parsedBody) => input.nodeHandler(mcpNodeRequestLike(request), response, parsedBody))
      .catch((error: unknown) => respondToRequestFailure(request, response, error, input.onerror))
  }
}

export async function serveDualEraMcpLoopbackHttp(
  input: {
    readonly factory: McpServerFactory
    readonly port: number
    readonly bearerToken: string
    readonly onerror?: (error: Error) => void
    readonly maxSubscriptions?: number
  } & McpHttpRequestBodyOptions,
) {
  if (Buffer.byteLength(input.bearerToken) < MIN_BEARER_TOKEN_BYTES) {
    throw new Error('Loopback MCP bearer tokens must contain at least 32 bytes.')
  }
  if (!Number.isInteger(input.port) || input.port < 0 || input.port > MAX_TCP_PORT) {
    throw new Error('Loopback MCP port must be an integer from 0 through 65535.')
  }
  const bodyPolicy = resolveMcpHttpRequestBodyPolicy(input)
  const expectedDigest = digest(input.bearerToken)
  const sdk = await loadMcpServerSdk()
  const handler = sdk.createMcpHandler(input.factory, {
    legacy: 'stateless',
    ...(input.maxSubscriptions === undefined ? {} : { maxSubscriptions: input.maxSubscriptions }),
    ...(input.onerror ? { onerror: input.onerror } : {}),
  })
  const authenticatedHandler = {
    fetch: async (request: Request) => {
      if (new URL(request.url).pathname !== MCP_PATH) {
        return new Response('Not found.', { status: HTTP_NOT_FOUND })
      }
      const rejected =
        sdk.hostHeaderValidationResponse(request, sdk.localhostAllowedHostnames()) ??
        sdk.originValidationResponse(request, sdk.localhostAllowedOrigins())
      if (rejected) return rejected
      if (!authorized(request, expectedDigest)) {
        return new Response('Bearer authentication required.', {
          status: HTTP_UNAUTHORIZED,
          headers: { 'WWW-Authenticate': 'Bearer' },
        })
      }
      return handler.fetch(request, {
        authInfo: {
          token: 'redacted',
          clientId: 'openwaggle-loopback-client',
          scopes: ['openwaggle:mcp'],
        },
      })
    },
  }
  const nodeHandler = sdk.toNodeHandler(authenticatedHandler, {
    ...(input.onerror ? { onerror: input.onerror } : {}),
  })
  const listener = makeLoopbackRequestListener({
    sdk,
    expectedDigest,
    nodeHandler,
    bodyPolicy,
    ...(input.onerror ? { onerror: input.onerror } : {}),
  })
  const listening = await loadHttpServer()
    .then(({ serveNodeHttpListener }) =>
      serveNodeHttpListener({ port: input.port, host: LOOPBACK_HOST }, listener),
    )
    .catch(async (error: unknown) => {
      await handler.close()
      throw error
    })
  let closed = false
  return {
    url: `http://${LOOPBACK_HOST}:${String(listening.port)}${MCP_PATH}`,
    close: async () => {
      if (closed) return
      closed = true
      await Promise.all([handler.close(), listening.close()])
    },
  }
}
