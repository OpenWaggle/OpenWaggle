// A second Session Host opening a vault's search index: waits until the file its second argument
// names appears, so several start together, then opens the index its first argument names and
// prints `opened` or the error. Started with Bun, which resolves the index's own imports.
import { existsSync } from 'node:fs'
import { VaultIndex } from '../../../src/main/adapters/memory/vault-index.ts'

const POLL_MS = 1
const [indexFile = '', goFile = ''] = process.argv.slice(2)
const pause = new Int32Array(new SharedArrayBuffer(4))
while (!existsSync(goFile)) Atomics.wait(pause, 0, 0, POLL_MS)
try {
  new VaultIndex(indexFile).close()
  process.stdout.write('opened')
} catch (error) {
  process.stdout.write(String(error))
}
