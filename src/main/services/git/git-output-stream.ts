import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'

/**
 * Runs Git and hands each piece of its standard output to `onChunk` as it arrives, with no
 * `maxBuffer`: for output that can pass any fixed buffer, such as the status of a tree with tens
 * of thousands of untracked files. Answers Git's exit code; -1 when it could not run or was
 * killed after `timeoutMs`.
 */
export async function streamGitOutput(
  cwd: string,
  args: readonly string[],
  onChunk: (chunk: Buffer) => void,
  timeoutMs: number,
) {
  // Hooks and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  return new Promise<number>((resolve) => {
    const child = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: timeoutMs,
    })
    child.stdout.on('data', onChunk)
    child.on('error', () => resolve(-1))
    child.on('close', (code) => resolve(code ?? -1))
  })
}

/** Splits NUL-separated output that arrives in pieces into whole entries. */
export function nulSeparatedEntries(onEntry: (entry: string) => void) {
  // A UTF-8 character can straddle two pieces; the decoder holds its first bytes back.
  const decoder = new StringDecoder('utf8')
  let pending = ''
  return {
    push(chunk: Buffer) {
      const parts = (pending + decoder.write(chunk)).split('\0')
      pending = parts.pop() ?? ''
      for (const part of parts) if (part !== '') onEntry(part)
    },
    end() {
      pending += decoder.end()
      if (pending !== '') onEntry(pending)
      pending = ''
    },
  }
}
