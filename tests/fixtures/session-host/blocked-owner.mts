// Takes Session Host ownership of the database its first argument names, prints `owned`, and
// blocks its thread while holding it, until it is killed.
import { acquireSessionHostOwnership } from '../../../src/main/session-host/session-host-ownership.ts'

try {
  const ownership = await acquireSessionHostOwnership(process.argv[2] ?? '')
  process.stdout.write('owned\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
  await ownership.release()
} catch (error) {
  process.stderr.write(String(error))
  process.exitCode = 1
}
