import path from 'node:path'

/**
 * Trusted main extension modules for the trusted main runtime tests: tests/fixtures/trusted-main/.
 * A test copies one to the package's `dist/main.mts` and its values to `dist/values.json`, both
 * built artifacts, so the runtime stages them together and the module reads its values from there.
 */
const TRUSTED_MAIN = path.resolve(import.meta.dirname, '../../../tests/fixtures/trusted-main')

export const TRUSTED_MAIN_MODULE = {
  /** `TrustedMainEgressValues`: tries one way out of the process, on Node or Bun. */
  egress: path.join(TRUSTED_MAIN, 'egress.mts'),
  /** `TrustedMainEgressValues` with a `BunEgressCase`: tries one of Bun's own ways out. */
  bunEgress: path.join(TRUSTED_MAIN, 'egress-bun.mts'),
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

/** The ways out of the process `egress.mts` tries, each named for the test that runs it. */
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

/** Bun's own ways out, which `egress-bun.mts` tries. */
export type BunEgressCase =
  | 'Bun.connect'
  | 'a named import of connect from bun'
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
 * What an egress module tries: `rawPort` is a local TCP server that must see no connection, `url`
 * an HTTPS server's, and `event` and `outcomeKey` name the process event the listener case waits
 * for and the global it records its outcome in.
 */
export interface TrustedMainEgressValues<Case extends string = TrustedMainEgressCase> {
  readonly case: Case
  readonly rawPort?: number
  readonly url?: string
  readonly event?: string
  readonly outcomeKey?: string
}
