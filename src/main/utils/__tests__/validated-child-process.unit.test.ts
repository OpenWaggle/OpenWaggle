import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../test-support/script-fixtures'
import { releaseValidatedChild, waitForChildExit } from '../validated-child-process'

// A caller collects the helper's output and validates before it releases the helper, so whatever
// the helper does first can happen before the release subscribes. Each case hung for good before.
describe('releaseValidatedChild', () => {
  // Guards the 60 s timeouts of profile-credential-owned-files.unit.test.ts on CI: the caller's
  // output listener took the helper's `ready`, and the release waited for a chunk never sent.
  it('releases a helper whose ready chunk an earlier stdout listener took', async () => {
    const child = spawn(process.execPath, [CHILD_SCRIPT.validatedHelper, '\nresult=done'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const exitCode = waitForChildExit(child)
    let output = ''
    child.stdout.setEncoding('utf8')
    const readyTaken = new Promise<void>((resolve) => {
      child.stdout.once('data', () => resolve())
    })
    child.stdout.on('data', (chunk: string) => {
      output += chunk
    })
    await readyTaken

    await releaseValidatedChild({ child, label: 'test helper' })

    await expect(exitCode).resolves.toBe(0)
    expect(output).toBe('ready\nresult=done')
  })

  it('refuses a helper that exited before validation', async () => {
    const child = spawn(process.execPath, [CHILD_SCRIPT.print, '', '73'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    await expect(waitForChildExit(child)).resolves.toBe(73)

    await expect(releaseValidatedChild({ child, label: 'test helper' })).rejects.toThrow(
      'test helper exited before validation (73).',
    )
  })
})
