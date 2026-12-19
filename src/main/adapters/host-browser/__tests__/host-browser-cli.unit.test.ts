import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { topLevelCliUsage } from '../../../top-level-cli-usage'
import { runBrowserCli } from '../host-browser-cli'

function run(args: readonly string[], output: ReturnType<typeof io>) {
  return Effect.runPromise(runBrowserCli(args, output.io).pipe(Effect.provide(NodeServices.layer)))
}

function io() {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    stdout,
    stderr,
    io: {
      root: '/host-browser',
      write: async (text: string) => {
        stdout.push(text)
      },
      writeError: (text: string) => {
        stderr.push(text)
      },
    },
  }
}

describe('openwaggle browser', () => {
  it('prints its usage for help', async () => {
    const output = io()
    await expect(run(['help'], output)).resolves.toBe(0)
    expect(output.stdout.join('')).toContain('openwaggle browser setup [--dry-run]')
  })

  it.each([
    [['install'], "unknown browser command 'install'"],
    [['setup', '--yes'], "unknown option '--yes'"],
  ])('refuses %j as a usage error', async (args, message) => {
    const output = io()
    await expect(run(args, output)).resolves.toBe(2)
    expect(output.stderr.join('')).toContain(message)
  })

  it('is listed among the top-level commands', () => {
    expect(topLevelCliUsage('1.0.0')).toMatch(/^ {2}browser {6}Set up Linux for the headless/mu)
  })
})
