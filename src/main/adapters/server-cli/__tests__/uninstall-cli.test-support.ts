import { PassThrough } from 'node:stream'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import type { OpenedTerminal } from '../../terminal-io/terminal-io'
import type { UninstallCliDependencies } from '../uninstall-cli'
import type { createFakeServerSystem } from './server-cli.test-support'

/** A terminal that answers each question with the next line. */
export function makeTerminal(lines: readonly string[]) {
  const input = new PassThrough()
  const output = new PassThrough()
  const queue = [...lines]
  output.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    if ((text.endsWith('? ') || text.endsWith('] ')) && queue.length > 0) {
      const next = queue.shift()
      if (next !== undefined) setImmediate(() => input.write(`${next}\n`))
    }
  })
  const terminal: OpenedTerminal = {
    input,
    output,
    close: () => {
      input.destroy()
      output.destroy()
    },
  }
  return terminal
}

/** Uninstall dependencies around a fake system, with a Host that stops. */
export function makeDeps(
  system: ReturnType<typeof createFakeServerSystem>['system'],
  overrides: Partial<UninstallCliDependencies> = {},
) {
  let stdout = ''
  let stderr = ''
  const stopHost = vi.fn(async () => 'stopped')
  const installStandaloneTarball = vi.fn(async () => true)
  const deps: UninstallCliDependencies = {
    system: Effect.succeed(system),
    stopHost,
    installStandaloneTarball,
    openTerminal: () => null,
    writeStdout: async (text) => {
      stdout += text
    },
    writeStderr: (text) => {
      stderr += text
    },
    ...overrides,
  }
  return { deps, stopHost, installStandaloneTarball, stdout: () => stdout, stderr: () => stderr }
}
