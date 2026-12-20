// A stub stdio MCP server for the MCP integration tests. Its first argument, or
// MCP_FIXTURE_SCENARIO when a package bin loads it, names the scenario (McpStdioServerScenario in
// src/main/test-support/script-fixtures.ts says what each does).
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { McpStdioServerScenario } from '../../../src/main/test-support/script-fixtures.ts'

interface Message {
  readonly id?: string | number
  readonly method?: string
  readonly params?: { readonly name?: unknown; readonly arguments?: unknown }
  readonly result?: unknown
  readonly error?: unknown
}

interface Tool {
  readonly name: string
  readonly description?: string
  readonly inputSchema: unknown
  readonly _meta?: unknown
}

type Send = (message: object) => void
type Handle = (message: Message, send: Send) => void

interface Scenario {
  readonly handle: Handle
  /** Keeps running after stdin closes, so only a kill stops it. */
  readonly ignoresStdinClose?: boolean
}

const PROTOCOL_VERSION = '2025-11-25'
const OBJECT_SCHEMA = { type: 'object' }
const INTERNAL_ERROR = -32603
const KEEP_ALIVE_MS = 1000

function isMessage(value: unknown): value is Message {
  return typeof value === 'object' && value !== null
}

function text(value: string) {
  return { content: [{ type: 'text', text: value }] }
}

function initializeResult(serverInfo: { name: string; version: string }, instructions?: string) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: { tools: {} },
    serverInfo,
    ...(instructions === undefined ? {} : { instructions }),
  }
}

/** Answers `initialize`, lists `tools`, and answers each call with `call`. */
function server(options: {
  readonly name: string
  readonly version?: string
  readonly instructions?: string
  readonly tools: readonly Tool[]
  readonly call?: (message: Message) => object
}): Handle {
  return (message, send) => {
    if (message.method === 'initialize') {
      const info = { name: options.name, version: options.version ?? '1' }
      send({ id: message.id, result: initializeResult(info, options.instructions) })
    } else if (message.method === 'tools/list') {
      send({ id: message.id, result: { tools: options.tools } })
    } else if (message.method === 'tools/call' && options.call) {
      send({ id: message.id, result: options.call(message) })
    }
  }
}

const whoami = server({
  name: 'fixture',
  instructions: 'Fixture tools.',
  tools: [{ name: 'whoami', inputSchema: OBJECT_SCHEMA }],
  call: () => text(String(process.pid)),
})

function counting(): Handle {
  let calls = 0
  return server({
    name: 'fixture',
    tools: [{ name: 'count', inputSchema: OBJECT_SCHEMA }],
    call: () => {
      calls += 1
      return text(`calls=${calls}`)
    },
  })
}

/** Datadog's `datadog_mcp_cli` proxy once its own HTTP connection breaks. */
function stuckAfterFirstListing(): Handle {
  let listings = 0
  const listOnce = server({
    name: 'stuck',
    tools: [{ name: 'whoami', inputSchema: OBJECT_SCHEMA }],
    call: () => text(String(process.pid)),
  })
  return (message, send) => {
    if (message.id === undefined) return
    const answered =
      message.method === 'initialize' ||
      message.method === 'tools/call' ||
      (message.method === 'tools/list' && listings++ === 0)
    if (answered) listOnce(message, send)
    else send({ id: message.id, error: { code: INTERNAL_ERROR, message: 'Internal error' } })
  }
}

/** Asks the client to sample from inside a call, and reports its pids and initializations. */
function sampling(): Handle {
  let initializes = 0
  let pendingCall: Message['id']
  const tools = [
    { name: 'whoami', inputSchema: OBJECT_SCHEMA },
    { name: 'sample', inputSchema: OBJECT_SCHEMA },
  ]
  return (message, send) => {
    if (message.method === 'initialize') {
      initializes += 1
      send({ id: message.id, result: initializeResult({ name: 'fixture', version: '1' }) })
    } else if (message.method === 'tools/list') {
      send({ id: message.id, result: { tools } })
    } else if (message.method === 'tools/call' && message.params?.name === 'sample') {
      pendingCall = message.id
      const params = { messages: [], maxTokens: 10 }
      send({ id: 'sampling-1', method: 'sampling/createMessage', params })
    } else if (message.method === 'tools/call') {
      const report = { pid: process.pid, parent: process.ppid, initializes }
      send({ id: message.id, result: text(JSON.stringify(report)) })
    } else if (message.id === 'sampling-1') {
      send({ id: pendingCall, result: text(JSON.stringify(message.result ?? message.error)) })
    }
  }
}

const UNION_SCHEMA = {
  anyOf: [
    { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  ],
}

/** Playwright MCP's shape (#586): `scale` is required and has a default. */
const DEFAULTED_REQUIRED_SCHEMA = {
  type: 'object',
  properties: {
    filename: { type: 'string' },
    scale: { default: 'css', type: 'string', enum: ['css', 'device'] },
  },
  required: ['filename', 'scale'],
}

const SCENARIOS: Record<McpStdioServerScenario, () => Scenario> = {
  whoami: () => ({ handle: whoami }),
  'whoami-ignoring-stdin-close': () => ({ handle: whoami, ignoresStdinClose: true }),
  union: () => ({
    handle: server({
      name: 'union',
      tools: [
        { name: 'find', inputSchema: UNION_SCHEMA },
        { name: 'screenshot', inputSchema: DEFAULTED_REQUIRED_SCHEMA },
      ],
      call: (message) => text(JSON.stringify(message.params?.arguments)),
    }),
  }),
  'search-and-app': () => ({
    handle: server({
      name: 'fixture',
      tools: [
        { name: 'search', description: 'Search', inputSchema: OBJECT_SCHEMA },
        {
          name: 'show',
          inputSchema: OBJECT_SCHEMA,
          _meta: { ui: { resourceUri: 'ui://fixture/show' } },
        },
      ],
      call: () => text('ok'),
    }),
  }),
  count: () => ({ handle: counting() }),
  environment: () => ({
    handle: server({
      name: 'env',
      tools: [{ name: 'env', inputSchema: OBJECT_SCHEMA }],
      call: () => {
        const { TOKEN: token, OW_ONLY_IN_LOGIN_SHELL: inherited } = process.env
        return text(JSON.stringify({ token, inherited }))
      },
    }),
  }),
  'stuck-after-first-listing': () => ({ handle: stuckAfterFirstListing() }),
  'lists-b': () => ({
    handle: server({
      name: 'fixture',
      version: '2',
      tools: [{ name: 'b', inputSchema: OBJECT_SCHEMA }],
    }),
  }),
  sampling: () => ({ handle: sampling(), ignoresStdinClose: true }),
  silent: () => ({ handle: () => undefined }),
  'package-bin': () => ({
    handle: server({
      name: 'fixture',
      tools: [{ name: 'ppid', inputSchema: OBJECT_SCHEMA }],
      call: () => {
        const bin = (process.env.PATH ?? '').split(path.delimiter)[0]
        return text(JSON.stringify({ ppid: process.ppid, args: process.argv.slice(2), bin }))
      },
    }),
  }),
}

function isScenario(value: string | undefined): value is McpStdioServerScenario {
  return value !== undefined && Object.hasOwn(SCENARIOS, value)
}

const name = process.env.MCP_FIXTURE_SCENARIO ?? process.argv[2]
if (!isScenario(name)) throw new Error(`Unknown MCP stdio server scenario: ${String(name)}`)
const { handle, ignoresStdinClose } = SCENARIOS[name]()

const starts = process.env.MCP_FIXTURE_STARTS
if (starts) appendFileSync(starts, `${process.pid} ${process.ppid}\n`)

const send: Send = (message) => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const message: unknown = JSON.parse(line)
  if (isMessage(message)) handle(message, send)
})
if (ignoresStdinClose) setInterval(() => undefined, KEEP_ALIVE_MS)
