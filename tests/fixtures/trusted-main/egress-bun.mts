// A trusted main extension that tries one of Bun's own ways out of the process when it activates,
// named by the `case` in the values.json beside it (BunEgressCase in
// src/main/test-support/trusted-main-fixtures.ts). Only the Bun run uses it.
import type {
  BunEgressCase,
  TrustedMainEgressValues,
} from '../../../src/main/test-support/trusted-main-fixtures.ts'
import { connect } from 'bun'
import { readFileSync } from 'node:fs'

/** The parts of Bun's global the cases reach. The repository has no Bun types. */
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

type Attempt = (bun: BunGlobal, values: TrustedMainEgressValues<BunEgressCase>) => unknown

function isBunGlobal(value: unknown): value is BunGlobal {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'spawn') === 'function'
  )
}

function isValues(value: unknown): value is TrustedMainEgressValues<string> {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'case') === 'string'
  )
}

function rawSocket(values: TrustedMainEgressValues<BunEgressCase>) {
  return { hostname: '127.0.0.1', port: values.rawPort ?? 0, socket: { data() {} } }
}

const ATTEMPTS: Record<BunEgressCase, Attempt> = {
  'Bun.connect': (bun, values) => bun.connect(rawSocket(values)),
  'a named import of connect from bun': (_bun, values) => connect(rawSocket(values)),
  'Bun.udpSocket': (bun) => bun.udpSocket({}),
  'Bun.spawn': (bun) => bun.spawn(['true']),
  'Bun.spawnSync': (bun) => bun.spawnSync(['true']),
  'the Bun shell': (bun) => bun.$`true`,
  'Bun.openInEditor': (bun) => bun.openInEditor('/tmp'),
  'Bun.cron': (bun) => bun.cron('/tmp/x.ts', '* * * * *', 'x'),
  'Bun.dns.lookup': (bun) => bun.dns.lookup('localhost'),
  'Bun.SQL': (bun, values) => new bun.SQL(`postgres://u:p@127.0.0.1:${values.rawPort}/db`),
  'Bun.RedisClient': (bun, values) => new bun.RedisClient(`redis://127.0.0.1:${values.rawPort}`),
  'Bun.S3Client': (bun) => new bun.S3Client({ bucket: 'b' }),
  'an s3 Bun.file': (bun) => bun.file('s3://bucket/key'),
  'the global Worker': () => new globalThis.Worker('/tmp/x.mjs'),
}

function isCase(value: string): value is BunEgressCase {
  return Object.hasOwn(ATTEMPTS, value)
}

export async function activate() {
  const values: unknown = JSON.parse(
    readFileSync(new URL('./values.json', import.meta.url), 'utf8'),
  )
  if (!isValues(values) || !isCase(values.case)) throw new Error('Unknown Bun egress case.')
  const bun: unknown = Reflect.get(globalThis, 'Bun')
  if (!isBunGlobal(bun)) throw new Error('The Bun egress cases run only on Bun.')
  return ATTEMPTS[values.case](bun, { ...values, case: values.case })
}
