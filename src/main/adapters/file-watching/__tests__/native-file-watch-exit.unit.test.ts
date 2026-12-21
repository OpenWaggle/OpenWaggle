import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { realpathSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { getCurrentProcessPath } from '../../../env'
import { CHILD_SCRIPT } from '../../../test-support/script-fixtures'

/**
 * Node.js, which runs the Host and the CLI that open these watches, and tells which resources keep
 * its event loop alive; Bun, which runs the unit tier, reports none. `bun --bun` puts a `node` that
 * is Bun first on the PATH, so the first `node` that is a file and is not Bun. An empty PATH
 * entry, which a shell reads as the working directory, is skipped.
 */
function nodeExecutable() {
  if (process.versions.bun === undefined) return process.execPath
  const bun = realpathSync(process.execPath)
  const directories = (getCurrentProcessPath() ?? '').split(path.delimiter)
  for (const directory of directories.filter((entry) => entry.length > 0)) {
    const candidate = path.join(directory, process.platform === 'win32' ? 'node.exe' : 'node')
    const real = (() => {
      try {
        return statSync(candidate).isFile() ? realpathSync(candidate) : null
      } catch {
        return null
      }
    })()
    if (real !== null && real !== bun) return candidate
  }
  throw new Error('Node.js is not on the PATH; the repository needs it (AGENTS.md).')
}

/**
 * Asks the process rather than waiting for its exit: a process with an open macOS watch, though
 * not held by it, exits only once `fseventsd` has stopped the watch. With many processes watching
 * at once that took seconds for Node.js and over a minute for Bun in a loaded test run.
 */
it('lets a short-lived process exit while its watch is still open', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-native-watch-exit-'))
  onTestFinished(() => fs.rm(folder, { recursive: true, force: true }))
  const child = spawn(nodeExecutable(), [CHILD_SCRIPT.watchAndReturn, folder], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => {
    child.kill('SIGKILL')
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk
  })
  const ended = once(child, 'close').then(() => null)
  while (!stdout.endsWith('\n')) {
    // A child that failed before its line ends with what it printed.
    const chunk = await Promise.race([once(child.stdout, 'data').then(String), ended])
    if (chunk === null) break
    stdout += chunk
  }

  // Nothing the watch added keeps the event loop alive, so it ends once the script returns.
  expect(stdout, `the child's stderr:\n${stderr}`).toBe('watching []\n')
})
