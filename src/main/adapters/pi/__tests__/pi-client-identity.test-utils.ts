import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Pi does not export the function it builds each request's identity with (sdk.js,
// `buildRequestOptions`), so tests read it from Pi's own module, the instance Pi's package uses.
const PI_CLIENT_IDENTITY_MODULE = path.resolve(
  'node_modules/@earendil-works/pi-coding-agent/dist/core/client-identity.js',
)

/**
 * The identity Pi gives each request. Since Pi 1.7.0 it no longer depends on the runtime's settings:
 * Pi removed its install telemetry setting and always attributes its requests to pi.
 */
export async function piRequestIdentity() {
  const piModule: unknown = await import(pathToFileURL(PI_CLIENT_IDENTITY_MODULE).href)
  const getClientIdentity: unknown =
    typeof piModule === 'object' && piModule !== null && 'getClientIdentity' in piModule
      ? piModule.getClientIdentity
      : undefined
  if (typeof getClientIdentity !== 'function') throw new Error('Pi client identity moved')
  const identity: unknown = Reflect.apply(getClientIdentity, undefined, [])
  if (typeof identity !== 'object' || identity === null) throw new Error('No Pi client identity')
  return identity
}
