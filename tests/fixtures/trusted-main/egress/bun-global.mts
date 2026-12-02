// Bun's global, for the cases that try Bun's own ways out. The repository has no Bun types, so the
// global is narrowed from unknown. The test stages this module beside the case's entry.
import { readValues } from './values.mts'

/** The parts of Bun's global the cases reach. */
interface BunGlobal {
  readonly connect: (options: object) => Promise<unknown>
  readonly udpSocket: (options: object) => Promise<unknown>
  readonly spawn: (command: readonly string[]) => unknown
  readonly spawnSync: (command: readonly string[]) => unknown
  readonly $: (strings: TemplateStringsArray) => Promise<unknown>
  readonly openInEditor: (path: string) => unknown
  readonly cron: (path: string, schedule: string, title: string) => Promise<unknown>
  readonly dns: { readonly lookup: (hostname: string) => Promise<unknown> }
  readonly SQL: new (url: string) => unknown
  readonly RedisClient: new (url: string) => unknown
  readonly S3Client: new (options: object) => unknown
  readonly file: (path: string) => unknown
}

function isBunGlobal(value: unknown): value is BunGlobal {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'spawn') === 'function'
  )
}

export function bun() {
  const global: unknown = Reflect.get(globalThis, 'Bun')
  if (!isBunGlobal(global)) throw new Error('The Bun egress cases run only on Bun.')
  return global
}

/** Options that connect a TCP socket to the local server that must see no connection. */
export function rawSocket() {
  return { hostname: '127.0.0.1', port: readValues().rawPort ?? 0, socket: { data() {} } }
}
