import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../test-support/script-fixtures'
import {
  createValidatedChildMarkers,
  releaseValidatedChild,
  waitForChildExit,
} from '../validated-child-process'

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

describe('createValidatedChildMarkers', () => {
  // Guards the 60 s timeout in cli-shim-mutation-races.unit.test.ts on CI: a helper that exited
  // while the parent was validating its directory fired `close` before waitFor('ready') subscribed.
  it('rejects when the helper already exited before waiting for ready', async () => {
    const child = spawn(process.execPath, [CHILD_SCRIPT.print, '', '74'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const markers = createValidatedChildMarkers(child, 'CLI shim mutation helper')
    await expect(waitForChildExit(child)).resolves.toBe(74)

    await expect(markers.waitFor('ready')).rejects.toThrow(
      'CLI shim mutation helper exited before ready (74).',
    )
  })

  it('consumes markers emitted before waitFor is called', async () => {
    const child = spawn(process.execPath, [CHILD_SCRIPT.print, 'ready\nvalidated\n', '0'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const markers = createValidatedChildMarkers(child, 'CLI shim mutation helper')
    await expect(waitForChildExit(child)).resolves.toBe(0)

    await expect(markers.waitFor('ready')).resolves.toBeUndefined()
    await expect(markers.waitFor('validated')).resolves.toBeUndefined()
    await expect(markers.waitFor('displaced')).rejects.toThrow(
      'CLI shim mutation helper exited before displaced (0).',
    )
  })

  it('does not match a marker that is only a suffix of another line', async () => {
    const child = spawn(process.execPath, [CHILD_SCRIPT.print, 'already\n', '0'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const markers = createValidatedChildMarkers(child, 'CLI shim mutation helper')
    await expect(waitForChildExit(child)).resolves.toBe(0)

    await expect(markers.waitFor('ready')).rejects.toThrow(
      'CLI shim mutation helper exited before ready (0).',
    )
  })

  it('rejects when the helper emits a spawn error before waitFor is called', async () => {
    const child = spawn('/nonexistent-openwaggle-marker-helper', [], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const markers = createValidatedChildMarkers(child, 'CLI shim mutation helper')
    await expect(waitForChildExit(child)).rejects.toThrow()

    await expect(markers.waitFor('ready')).rejects.toThrow()
  })
})
