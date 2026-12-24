import { createServer, type Server } from 'node:http'
import { startForwardProxy, type ForwardProxyOptions } from '../../../test-support/forward-proxy'
import { sendGithubHttp } from '../../source-control/github-api/github-api-http'

/** Hosts that resolve nowhere: only a request through the test proxy reaches them. */
export const MODEL_HOST = 'models.proxy-test.invalid'
export const GITHUB_HOST = 'api.proxy-test.invalid'

const servers: Server[] = []
const closers: (() => Promise<void>)[] = []

/** The globals `undici.install()` replaces, put back after the file. */
const INSTALLED_GLOBALS = ['fetch', 'Headers', 'Request', 'Response', 'FormData'] as const
const DISPATCHER_KEYS = [
  Symbol.for('undici.globalDispatcher.1'),
  Symbol.for('undici.globalDispatcher.2'),
]

/** A port nothing listens on: a proxy address there is a wrong one. */
export async function closedPort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (address === null || typeof address === 'string') throw new Error('No port.')
  return address.port
}

export function snapshotFetchGlobals() {
  const saved = [...INSTALLED_GLOBALS, ...DISPATCHER_KEYS].map(
    (key) => [key, Reflect.get(globalThis, key)] as const,
  )
  return () => {
    for (const [key, value] of saved) Reflect.set(globalThis, key, value)
  }
}

function sseChunk(delta: object, finish: string | null) {
  const chunk = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'echo' }
  return `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
}

/** An OpenAI-compatible model and a GitHub API on one local server. */
export async function startTarget() {
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/') === true) {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(sseChunk({ role: 'assistant', content: 'hello' }, null))
      response.write(sseChunk({}, 'stop'))
      response.end('data: [DONE]\n\n')
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"number":1}')
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('The target has no port.')
  return address.port
}

/** A proxy that sends every target to the local server on `targetPort`. */
export async function startRoutingProxy(
  targetPort: number,
  options: Omit<ForwardProxyOptions, 'route'> = {},
) {
  const proxy = await startForwardProxy({
    ...options,
    route: () => ({ host: '127.0.0.1', port: targetPort }),
  })
  closers.push(proxy.close)
  return proxy
}

export async function closeTestServers() {
  await Promise.all(closers.splice(0).map((close) => close()))
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))))
}

/** One GitHub API read the way the change-request service sends it. */
export function readPullRequest(origin: string) {
  return sendGithubHttp((url, init) => globalThis.fetch(url, init), {
    host: 'github.com',
    url: `${origin}/repos/o/r/pulls/1`,
    method: 'GET',
    headers: {},
    body: null,
    origin,
    maxBytes: 10_000,
    tail: false,
    timeoutMs: 5_000,
    idempotent: false,
  })
}
