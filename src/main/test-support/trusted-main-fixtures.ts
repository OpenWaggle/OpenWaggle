import path from 'node:path'

/**
 * Trusted main extension modules for the trusted main runtime tests: tests/fixtures/trusted-main/.
 * A test copies one to the package's `dist/main.mts` and its values to `dist/values.json`, both
 * built artifacts, so the runtime stages them together and the module reads its values from there.
 */
const TRUSTED_MAIN = path.resolve(import.meta.dirname, '../../../tests/fixtures/trusted-main')

export const TRUSTED_MAIN_MODULE = {
  /** `{ eventsFile, cleanupFile }`: records what its context holds, and its cleanup. */
  context: path.join(TRUSTED_MAIN, 'context.mts'),
  /** Activates and does nothing. */
  empty: path.join(TRUSTED_MAIN, 'empty.mts'),
  /** Exports no `activate`. */
  notActivate: path.join(TRUSTED_MAIN, 'not-activate.mts'),
  /** `{ eventsFile }`: appends the value of the `./helper.mts` beside it. */
  transitiveMain: path.join(TRUSTED_MAIN, 'transitive', 'main.mts'),
  /** The helper `transitiveMain` imports, whose value is `old`. */
  transitiveHelper: path.join(TRUSTED_MAIN, 'transitive', 'helper.mts'),
  /** The same helper changed: its value is `new`. */
  transitiveHelperChanged: path.join(TRUSTED_MAIN, 'transitive', 'helper-changed.mts'),
} as const

/** The ways out of the process the egress modules try, each named for the test that runs it. */
export type TrustedMainEgressCase =
  | 'a namespace import of node:net'
  | 'a dynamic import of node:net'
  | 'net loaded through require'
  | 'a socket constructed directly'
  | 'a named import of tls.connect'
  | 'a custom http createConnection'
  | 'a custom Node HTTP agent'
  | 'an agent that opens its own socket'
  | 'a namespace import of http2.connect'
  | 'a UDP socket constructed directly'
  | 'a named import of dns.lookup'
  | 'a DNS Resolver instance'
  | 'a child process constructed directly'
  | 'a named import of child_process.exec'
  | 'a namespace import of worker_threads'
  | 'a Worker constructed through Reflect'
  | 'the global WebSocket'
  | 'a fetch proxy'
  | 'a fetch Unix socket'
  | 'an HTTPS request to the url'
  | 'a socket the response callback of an HTTPS request to the url opens'
  | 'an HTTPS request with a custom DNS lookup'
  | 'a fetch with a custom dispatcher'
  | 'a fetch of a Request with a custom dispatcher'
  | 'an HTTPS request to a Unix socket path'
  | 'a named import of child_process.spawn'
  | 'a spawnSync in a listener for the event'
  | 'a named import of dgram.createSocket'
  | 'a named import of dns/promises resolve4'
  | 'a named import of http2.connect'
  | 'a named import of worker_threads.Worker'
  | 'a named import of net.connect to port 443'
  | 'a fetch to api.github.com'
  | 'a cleanup that fetches api.github.com'

/** Bun's own ways out, which the `bun-*` egress modules try. */
export type BunEgressCase =
  | 'Bun.connect'
  | 'a named import of connect from bun'
  | 'connect from the bun module'
  | 'Bun.udpSocket'
  | 'Bun.spawn'
  | 'Bun.spawnSync'
  | 'the Bun shell'
  | 'Bun.openInEditor'
  | 'Bun.cron'
  | 'Bun.dns.lookup'
  | 'Bun.SQL'
  | 'Bun.RedisClient'
  | 'Bun.S3Client'
  | 'an s3 Bun.file'
  | 'the global Worker'

/**
 * What an egress module reads from its values.json: `rawPort` is a local TCP server that must see
 * no connection, `url` an HTTPS server's, and `event` and `outcomeKey` name the process event the
 * listener case waits for and the global it records its outcome in.
 */
export interface TrustedMainEgressValues {
  readonly rawPort?: number
  readonly url?: string
  readonly event?: string
  readonly outcomeKey?: string
}

/**
 * The module of each egress case, in tests/fixtures/trusted-main/egress/. Each imports only the
 * form its case is named for, so a guard that misses one form fails that case alone.
 */
const EGRESS_MODULES: Record<TrustedMainEgressCase, string> = {
  'a namespace import of node:net': 'namespace-net.mts',
  'a dynamic import of node:net': 'dynamic-import-net.mts',
  'net loaded through require': 'require-net.mts',
  'a socket constructed directly': 'net-socket-constructor.mts',
  'a named import of tls.connect': 'tls-connect.mts',
  'a custom http createConnection': 'http-create-connection.mts',
  'a custom Node HTTP agent': 'https-custom-agent.mts',
  'an agent that opens its own socket': 'https-agent-own-socket.mts',
  'a namespace import of http2.connect': 'namespace-http2.mts',
  'a UDP socket constructed directly': 'dgram-socket-constructor.mts',
  'a named import of dns.lookup': 'dns-lookup.mts',
  'a DNS Resolver instance': 'dns-resolver.mts',
  'a child process constructed directly': 'child-process-constructor.mts',
  'a named import of child_process.exec': 'child-process-exec.mts',
  'a namespace import of worker_threads': 'namespace-worker-threads.mts',
  'a Worker constructed through Reflect': 'reflect-worker.mts',
  'the global WebSocket': 'global-websocket.mts',
  'a fetch proxy': 'fetch-proxy.mts',
  'a fetch Unix socket': 'fetch-unix-socket.mts',
  'an HTTPS request to the url': 'https-request.mts',
  'a socket the response callback of an HTTPS request to the url opens':
    'https-response-callback-socket.mts',
  'an HTTPS request with a custom DNS lookup': 'https-custom-lookup.mts',
  'a fetch with a custom dispatcher': 'fetch-dispatcher.mts',
  'a fetch of a Request with a custom dispatcher': 'request-dispatcher.mts',
  'an HTTPS request to a Unix socket path': 'https-unix-socket-path.mts',
  'a named import of child_process.spawn': 'child-process-spawn.mts',
  'a spawnSync in a listener for the event': 'spawn-sync-in-listener.mts',
  'a named import of dgram.createSocket': 'dgram-create-socket.mts',
  'a named import of dns/promises resolve4': 'dns-promises-resolve4.mts',
  'a named import of http2.connect': 'http2-connect.mts',
  'a named import of worker_threads.Worker': 'worker-threads-worker.mts',
  'a named import of net.connect to port 443': 'net-connect-443.mts',
  'a fetch to api.github.com': 'fetch.mts',
  'a cleanup that fetches api.github.com': 'cleanup-fetch.mts',
}

/**
 * The module of each Bun egress case, in tests/fixtures/trusted-main/egress/bun/: a TypeScript
 * project of its own, so the `bun` module its bun.d.ts declares reaches no other code.
 */
const BUN_EGRESS_MODULES: Record<BunEgressCase, string> = {
  'Bun.connect': 'bun-connect.mts',
  'a named import of connect from bun': 'bun-named-import-connect.mts',
  'connect from the bun module': 'bun-module-connect.mts',
  'Bun.udpSocket': 'bun-udp-socket.mts',
  'Bun.spawn': 'bun-spawn.mts',
  'Bun.spawnSync': 'bun-spawn-sync.mts',
  'the Bun shell': 'bun-shell.mts',
  'Bun.openInEditor': 'bun-open-in-editor.mts',
  'Bun.cron': 'bun-cron.mts',
  'Bun.dns.lookup': 'bun-dns-lookup.mts',
  'Bun.SQL': 'bun-sql.mts',
  'Bun.RedisClient': 'bun-redis-client.mts',
  'Bun.S3Client': 'bun-s3-client.mts',
  'an s3 Bun.file': 'bun-s3-file.mts',
  'the global Worker': 'bun-global-worker.mts',
}

const EGRESS = path.join(TRUSTED_MAIN, 'egress')
const BUN_EGRESS = path.join(EGRESS, 'bun')

function isBunEgressCase(
  egressCase: TrustedMainEgressCase | BunEgressCase,
): egressCase is BunEgressCase {
  return Object.hasOwn(BUN_EGRESS_MODULES, egressCase)
}

/**
 * The entry and the modules staged beside it of a package whose extension tries `egressCase`: a
 * Node case's module with values.mts, or a Bun case's with bun-global.mts.
 */
export function trustedMainEgress(egressCase: TrustedMainEgressCase | BunEgressCase) {
  if (isBunEgressCase(egressCase)) {
    return {
      main: path.join(BUN_EGRESS, BUN_EGRESS_MODULES[egressCase]),
      modules: [{ name: 'bun-global.mts', source: path.join(BUN_EGRESS, 'bun-global.mts') }],
    }
  }
  return {
    main: path.join(EGRESS, EGRESS_MODULES[egressCase]),
    modules: [{ name: 'values.mts', source: path.join(EGRESS, 'values.mts') }],
  }
}
