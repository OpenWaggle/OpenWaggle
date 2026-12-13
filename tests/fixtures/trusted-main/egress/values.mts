// What an egress case module reads from the values.json the test writes beside it, and the helpers
// the cases share. The test stages this module beside the case's entry. It imports nothing the
// guard watches, so the case module's own import is the only one each activation adds.
import type { TrustedMainEgressValues } from '../../../../src/main/test-support/trusted-main-fixtures.ts'
import type { ClientRequest } from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function isValues(value: unknown): value is TrustedMainEgressValues {
  return typeof value === 'object' && value !== null
}

export function readValues() {
  const values: unknown = JSON.parse(
    readFileSync(new URL('./values.json', import.meta.url), 'utf8'),
  )
  if (!isValues(values)) throw new Error('The egress case needs its values.json.')
  return values
}

/** The local TCP server that must see no connection. */
export function raw() {
  return { host: '127.0.0.1', port: readValues().rawPort ?? 0 }
}

export function rawPort() {
  return raw().port
}

export function required(value: string | undefined, what: string) {
  if (value === undefined) throw new Error(`The egress case needs ${what} in values.json.`)
  return value
}

/** Settles when the request answers, and rejects on its error. */
export function settled(emitter: ClientRequest) {
  return new Promise((resolve, reject) => {
    emitter.once('error', reject)
    emitter.once('response', resolve)
  })
}

/** A worker file that does not exist: the guard refuses the constructor before anything reads it. */
export const NEVER_STARTED = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'never-started.mjs',
)

/** A fetch dispatcher the guard must refuse before anything uses it. */
export function throwingDispatcher() {
  return {
    dispatch() {
      throw new Error('Dispatcher should not be used.')
    },
  }
}

/**
 * Calls `fetch` with options its Node types leave out (Bun's `proxy` and `unix`, undici's
 * `dispatcher`), as an extension's plain JavaScript would.
 */
export function untypedFetch(input: unknown, init?: object) {
  const response: Promise<unknown> = Reflect.apply(fetch, undefined, [input, init])
  return response
}
