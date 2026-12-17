// Another OpenWaggle process, as far as the Git mutation lock goes. Takes the lock of the
// repository whose common Git directory its first argument names, with the product's own code,
// prints `held`, and holds it until a line arrives on stdin (it then gives the lock back and
// prints `released`) or it is killed.
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { installPlatformServices } from '../../../src/main/platform/platform-services.ts'
import { acquireGitMutationFileLock } from '../../../src/main/services/git/mutation-lock-file.ts'

// A process of its own, so it installs the platform services itself, as the main process does.
installPlatformServices(
  Effect.runSync(Layer.buildWithScope(NodeServices.layer, Scope.makeUnsafe())),
)

const WAIT_LIMIT_MS = 60_000

try {
  const release = await acquireGitMutationFileLock(process.argv[2] ?? '', WAIT_LIMIT_MS)
  process.stdout.write('held\n')
  process.stdin.once('data', () => {
    void release().then(() => {
      process.stdout.write('released\n')
      process.exit(0)
    })
  })
} catch (error) {
  process.stderr.write(String(error))
  process.exitCode = 1
}
