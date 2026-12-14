import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ stdout: vi.fn(async (_text: string) => undefined) }))

vi.mock('../cli-stdout', () => ({ writeCliStdout: mocks.stdout }))

import { runBrowserCli } from '../browser-cli'
import { topLevelCliUsage } from '../top-level-cli-usage'

describe('openwaggle browser', () => {
  let stderr: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mocks.stdout.mockClear()
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })
  afterEach(() => stderr.mockRestore())

  it('prints its usage for help', async () => {
    await expect(runBrowserCli(['help'])).resolves.toBe(0)
    expect(String(mocks.stdout.mock.calls[0]?.[0])).toContain(
      'openwaggle browser setup [--dry-run]',
    )
  })

  it.each([
    [['install'], "unknown browser command 'install'"],
    [['setup', '--yes'], "unknown option '--yes'"],
  ])('refuses %j as a usage error', async (args, message) => {
    await expect(runBrowserCli(args)).resolves.toBe(2)
    expect(String(stderr.mock.calls[0]?.[0])).toContain(message)
  })

  it('is listed among the top-level commands', () => {
    expect(topLevelCliUsage('1.0.0')).toMatch(/^ {2}browser {6}Set up this Linux host/mu)
  })
})
