// Takes Session Host ownership of the database its first argument names, prints `owned`, and
// blocks its thread while holding it, until it is killed.
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { installPlatformServices } from '../../../src/main/platform/platform-services.ts'
import { acquireSessionHostOwnership } from '../../../src/main/session-host/session-host-ownership.ts'

// A plain Node process: it installs the platform services as the main entry would.
installPlatformServices(
  Effect.runSync(Layer.buildWithScope(NodeServices.layer, Scope.makeUnsafe())),
)

try {
  const ownership = await acquireSessionHostOwnership(process.argv[2] ?? '')
  process.stdout.write('owned\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
  await ownership.release()
} catch (error) {
  process.stderr.write(String(error))
  process.exitCode = 1
}
