/**
 * The preload build's shape: each preload entry is one self-contained file that loads only the
 * modules a sandboxed preload can require (scripts/preload-bundle-requires.ts). Runs after
 * `electron-vite build`, beside check:main-bundle.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { preloadBundleFailures } from './preload-bundle-requires'

const PRELOAD_OUT_DIRECTORY = path.resolve('out/preload')

function main() {
  const files = readdirSync(PRELOAD_OUT_DIRECTORY)
  const failures = preloadBundleFailures(files, (file) =>
    readFileSync(path.join(PRELOAD_OUT_DIRECTORY, file), 'utf8'),
  )
  if (failures.length > 0) throw new Error(failures.join('\n'))
  process.stdout.write(`${String(files.length)} preload files, each self-contained\n`)
}

try {
  main()
} catch (error: unknown) {
  console.error(error)
  process.exitCode = 1
}
