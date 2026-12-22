import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { promisify } from 'node:util'
import { execFailure } from './exec-failure'

const execFileAsync = promisify(execFile)

function extractBlock(source: string, name: string) {
  const startMarker = `# BEGIN TESTABLE ${name}`
  const endMarker = `# END TESTABLE ${name}`
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker)
  if (start < 0 || end <= start) throw new Error(`Missing installer block: ${name}`)
  return source.slice(start + startMarker.length, end)
}

/**
 * Runs `command` in bash after the named `# BEGIN TESTABLE` blocks of `scripts/install.sh`, with
 * `args` as its positional parameters. A failure resolves with its exit code instead of throwing.
 */
export async function runInstallerBlock(
  blocks: readonly string[],
  command: string,
  args: readonly string[] = [],
) {
  const source = await fs.readFile('scripts/install.sh', 'utf8')
  const preamble = blocks.map((block) => extractBlock(source, block)).join('\n')
  const script = `set -euo pipefail\n${preamble}\n${command}`
  return execFileAsync('bash', ['-c', script, 'installer-server-check-test', ...args]).catch(
    execFailure,
  )
}
