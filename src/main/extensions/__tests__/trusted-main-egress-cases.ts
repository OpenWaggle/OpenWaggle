/**
 * The egress paths the runtime tests try, each through its own trusted main fixture module in
 * tests/fixtures/trusted-main/egress/ (`trustedMainEgress`), which imports only the form the case
 * is named for. A child process
 * runs `--version` and a worker names a file that does not exist: the guard refuses both before
 * anything starts, and without it nothing would run from source text.
 */
import type { BunEgressCase, TrustedMainEgressCase } from '../../test-support/trusted-main-fixtures'

export const RAW_SOCKET = 'Raw sockets are not permitted'
const PROCESS = 'Child processes can bypass declared network origins'
const WORKER = 'Worker threads can bypass trusted main network guards'
const UDP = 'UDP sockets are not permitted'
const DNS = 'Direct DNS resolution can bypass declared network origins'
const CLIENT = 'Database, Redis and S3 clients connect outside the declared HTTPS origins'
const runtimeGlobals: object = globalThis
export const RUNS_ON_BUN = 'Bun' in runtimeGlobals && typeof runtimeGlobals.Bun === 'object'

export interface EgressCase<Case extends string = TrustedMainEgressCase> {
  readonly name: Case
  readonly denial: string
}

/**
 * Every way into the guarded builtins that Bun's fixed ESM exports used to leave open, and the
 * shared prototypes below them. Each runs on Node and on Bun.
 */
export const BUILTIN_CASES: readonly EgressCase[] = [
  { name: 'a namespace import of node:net', denial: RAW_SOCKET },
  { name: 'a dynamic import of node:net', denial: RAW_SOCKET },
  { name: 'net loaded through require', denial: RAW_SOCKET },
  { name: 'a socket constructed directly', denial: RAW_SOCKET },
  { name: 'a named import of tls.connect', denial: RAW_SOCKET },
  { name: 'a custom http createConnection', denial: RAW_SOCKET },
  { name: 'a custom Node HTTP agent', denial: 'Custom agents can bypass the declared origin' },
  { name: 'an agent that opens its own socket', denial: RAW_SOCKET },
  { name: 'a namespace import of http2.connect', denial: 'HTTP/2 clients are not permitted' },
  { name: 'a UDP socket constructed directly', denial: UDP },
  { name: 'a named import of dns.lookup', denial: DNS },
  { name: 'a DNS Resolver instance', denial: DNS },
  { name: 'a child process constructed directly', denial: PROCESS },
  { name: 'a named import of child_process.exec', denial: PROCESS },
  { name: 'a namespace import of worker_threads', denial: WORKER },
  { name: 'a Worker constructed through Reflect', denial: WORKER },
  { name: 'the global WebSocket', denial: 'WebSocket clients are not permitted' },
  { name: 'a fetch proxy', denial: 'Fetch proxies can bypass the declared origin' },
  { name: 'a fetch Unix socket', denial: 'Unix socket paths can bypass the declared origin' },
]

/** APIs only Bun has. The Node run has no such globals to reach. */
export const BUN_CASES: readonly EgressCase<BunEgressCase>[] = [
  { name: 'Bun.connect', denial: RAW_SOCKET },
  { name: 'a named import of connect from bun', denial: RAW_SOCKET },
  { name: 'connect from the bun module', denial: RAW_SOCKET },
  { name: 'Bun.udpSocket', denial: UDP },
  { name: 'Bun.spawn', denial: PROCESS },
  { name: 'Bun.spawnSync', denial: PROCESS },
  { name: 'the Bun shell', denial: PROCESS },
  { name: 'Bun.openInEditor', denial: PROCESS },
  { name: 'Bun.cron', denial: 'Scheduled system jobs' },
  { name: 'Bun.dns.lookup', denial: DNS },
  { name: 'Bun.SQL', denial: CLIENT },
  { name: 'Bun.RedisClient', denial: CLIENT },
  { name: 'Bun.S3Client', denial: CLIENT },
  { name: 'an s3 Bun.file', denial: CLIENT },
  { name: 'the global Worker', denial: WORKER },
]
