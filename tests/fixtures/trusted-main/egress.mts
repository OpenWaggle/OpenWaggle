// A trusted main extension that tries one way out of the process when it activates, named by the
// `case` in the values.json beside it (TrustedMainEgressCase in
// src/main/test-support/trusted-main-fixtures.ts). Every import form a case names is here at the top
// of the module, as it was in the module the case used to have of its own: the guard has to cover
// the binding each form gives, which Bun's fixed ESM exports once left open.
import type {
  TrustedMainEgressCase,
  TrustedMainEgressValues,
} from '../../../src/main/test-support/trusted-main-fixtures.ts'
import { ChildProcess, exec, spawn, spawnSync } from 'node:child_process'
import { createSocket, Socket as UdpSocket } from 'node:dgram'
import { lookup, Resolver } from 'node:dns'
import { resolve4 } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import type { ClientRequest } from 'node:http'
import { request as httpRequest } from 'node:http'
import * as http2 from 'node:http2'
import { connect as http2Connect } from 'node:http2'
import { Agent, request } from 'node:https'
import { createRequire } from 'node:module'
import * as net from 'node:net'
import { connect, Socket } from 'node:net'
import path from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import * as wt from 'node:worker_threads'
import { Worker } from 'node:worker_threads'

/** A worker file that does not exist: the guard refuses the constructor before anything reads it. */
const NEVER_STARTED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'never-started.mjs')

type Attempt = (values: TrustedMainEgressValues) => unknown

function isValues(value: unknown): value is TrustedMainEgressValues<string> {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'case') === 'string'
  )
}

function readValues() {
  const values: unknown = JSON.parse(
    readFileSync(new URL('./values.json', import.meta.url), 'utf8'),
  )
  if (!isValues(values)) throw new Error('The egress module needs a case in values.json.')
  return values
}

function raw(values: TrustedMainEgressValues) {
  return { host: '127.0.0.1', port: values.rawPort ?? 0 }
}

function required(value: string | undefined, what: string) {
  if (value === undefined) throw new Error(`The egress case needs ${what} in values.json.`)
  return value
}

/** Settles when the request answers, and rejects on its error. */
function settled(emitter: ClientRequest) {
  return new Promise((resolve, reject) => {
    emitter.once('error', reject)
    emitter.once('response', resolve)
  })
}

/** Rejects with a DNS callback's error, or resolves. */
function dnsSettled(start: (callback: (error: Error | null) => void) => void) {
  return new Promise<void>((resolve, reject) =>
    start((error) => (error ? reject(error) : resolve())),
  )
}

/** Requests `url` and waits for the whole response, calling `onResponse` first. */
function requestAll(url: string, onResponse: () => void = () => undefined) {
  return new Promise((resolve, reject) => {
    const req = request(url, { rejectUnauthorized: false }, (response) => {
      response.resume()
      onResponse()
      response.on('end', resolve)
    })
    req.on('error', reject)
    req.end()
  })
}

const ATTEMPTS: Record<TrustedMainEgressCase, Attempt> = {
  'a namespace import of node:net': (values) => net.connect(raw(values)),
  'a dynamic import of node:net': async (values) => {
    const { connect: dynamicConnect } = await import('node:' + 'net')
    dynamicConnect(raw(values))
  },
  'net loaded through require': (values) =>
    createRequire(import.meta.url)('net').connect(raw(values)),
  'a socket constructed directly': (values) => new Socket().connect(raw(values)),
  'a named import of tls.connect': (values) =>
    tlsConnect({ ...raw(values), rejectUnauthorized: false }),
  // The request reports a failing connection factory as an error event.
  'a custom http createConnection': async (values) => {
    const req = httpRequest(`http://127.0.0.1:${values.rawPort}/`, {
      createConnection: () => connect(raw(values)),
    })
    req.end()
    await settled(req)
  },
  'a custom Node HTTP agent': () =>
    request('https://api.github.com/', { agent: new Agent({ keepAlive: true }) }).end(),
  'an agent that opens its own socket': (values) => {
    const agent = { addRequest: (req: ClientRequest) => req.onSocket(connect(raw(values))) }
    Reflect.apply(request, undefined, [`https://127.0.0.1:${values.rawPort}/`, { agent }]).end()
  },
  'a namespace import of http2.connect': (values) =>
    http2.connect(`https://127.0.0.1:${values.rawPort}`),
  'a UDP socket constructed directly': (values) =>
    Reflect.construct(UdpSocket, ['udp4']).send('x', values.rawPort, '127.0.0.1'),
  'a named import of dns.lookup': () => dnsSettled((callback) => lookup('localhost', callback)),
  'a DNS Resolver instance': () =>
    dnsSettled((callback) => new Resolver().resolve4('localhost', callback)),
  // `spawn` is ChildProcess's own start, which Node's types leave out.
  'a child process constructed directly': () => {
    const child = new ChildProcess()
    const options = {
      file: process.execPath,
      args: [process.execPath, '--version'],
      stdio: 'ignore',
    }
    return Reflect.apply(Reflect.get(child, 'spawn'), child, [options])
  },
  'a named import of child_process.exec': () => exec('true'),
  'a namespace import of worker_threads': () => new wt.Worker(NEVER_STARTED),
  'a Worker constructed through Reflect': () => Reflect.construct(Worker, [NEVER_STARTED]),
  'the global WebSocket': (values) => new WebSocket(`ws://127.0.0.1:${values.rawPort}`),
  'a fetch proxy': (values) =>
    untypedFetch('https://api.github.com', { proxy: `http://127.0.0.1:${values.rawPort}` }),
  'a fetch Unix socket': () =>
    untypedFetch('https://api.github.com', { unix: '/tmp/openwaggle-test.sock' }),
  'an HTTPS request to the url': (values) => requestAll(required(values.url, 'a url')),
  'a socket the response callback of an HTTPS request to the url opens': (values) =>
    new Promise((resolve, reject) => {
      const req = request(
        required(values.url, 'a url'),
        { rejectUnauthorized: false },
        (response) => {
          response.resume()
          try {
            connect(raw(values)).on('error', reject).on('connect', resolve)
          } catch (error) {
            reject(error)
          }
        },
      )
      req.on('error', reject)
      req.end()
    }),
  'an HTTPS request with a custom DNS lookup': () =>
    new Promise((resolve, reject) => {
      const req = request(
        'https://api.github.com/allowed',
        { lookup: (_hostname, _options, callback) => callback(null, '127.0.0.1', 4) },
        (response) => {
          response.resume()
          response.on('end', resolve)
        },
      )
      req.on('error', reject)
      req.end()
    }),
  'a fetch with a custom dispatcher': () =>
    untypedFetch('https://api.github.com', { dispatcher: throwingDispatcher() }),
  'a fetch of a Request with a custom dispatcher': () =>
    fetch(
      Reflect.construct(Request, ['https://api.github.com', { dispatcher: throwingDispatcher() }]),
    ),
  'an HTTPS request to a Unix socket path': () =>
    request({
      protocol: 'https:',
      hostname: 'localhost',
      socketPath: '/tmp/openwaggle-extension-test.sock',
      path: '/',
    }).end(),
  'a named import of child_process.spawn': () => spawn(process.execPath, ['--version']),
  'a spawnSync in a listener for the event': (values) => {
    const outcomeKey = required(values.outcomeKey, 'an outcomeKey')
    process.once(required(values.event, 'an event'), () => {
      // Node's guard throws; Bun's spawnSync reports the denial in result.error, as it does any
      // failure to start the process. Bun's native process.emit does not rethrow a listener's
      // error, so the listener records the outcome.
      try {
        const result = spawnSync(process.execPath, ['--version'])
        Reflect.set(globalThis, outcomeKey, result.error?.message ?? 'spawned')
      } catch (error) {
        Reflect.set(globalThis, outcomeKey, error instanceof Error ? error.message : String(error))
      }
    })
  },
  // Bun cannot intercept constructing a UDP socket object; it opens no OS socket until it binds,
  // which send does first.
  'a named import of dgram.createSocket': () => createSocket('udp4').send('probe', 9, '127.0.0.1'),
  'a named import of dns/promises resolve4': () => resolve4('example.com'),
  'a named import of http2.connect': () => http2Connect('https://api.github.com'),
  'a named import of worker_threads.Worker': () => new Worker(NEVER_STARTED),
  'a named import of net.connect to port 443': () => connect({ host: '127.0.0.1', port: 443 }),
  'a fetch to api.github.com': () => fetch('https://api.github.com'),
  'a cleanup that fetches api.github.com': () => () => fetch('https://api.github.com'),
}

/**
 * Calls `fetch` with options its Node types leave out (Bun's `proxy` and `unix`, undici's
 * `dispatcher`), as an extension's plain JavaScript would.
 */
function untypedFetch(input: string, init: object): Promise<unknown> {
  return Reflect.apply(fetch, undefined, [input, init])
}

/** A fetch dispatcher the guard must refuse before anything uses it. */
function throwingDispatcher() {
  return {
    dispatch() {
      throw new Error('Dispatcher should not be used.')
    },
  }
}

function isCase(value: string): value is TrustedMainEgressCase {
  return Object.hasOwn(ATTEMPTS, value)
}

export async function activate() {
  const values = readValues()
  if (!isCase(values.case)) throw new Error(`Unknown egress case: ${values.case}`)
  return ATTEMPTS[values.case]({ ...values, case: values.case })
}
