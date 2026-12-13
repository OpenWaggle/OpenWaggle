import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { describe, expect, it, vi } from 'vitest'
import {
  call,
  canonicalProject,
  edits,
  harness,
  PROJECT_PATH,
} from './host-workspace-files.test-harness'

/**
 * The desktop app's connection closing interrupts a Host UI operation. A save or a tree change
 * that already started still ends on disk, so the Host must still drop its Git status for that
 * tree afterwards; an interruptible step skipped the invalidation and left a stale status.
 */
describe('workspace file changes when the desktop app goes away', () => {
  it.each<[HostBackedGuiChannel, object]>([
    [
      'workspace-files:write',
      { projectPath: PROJECT_PATH, path: 'a.ts', content: 'x', expectedRevision: 'r1' },
    ],
    ['workspace-files:apply-document-edits', edits(1, 1, 'x')],
    ['workspace-files:create-entry', { projectPath: PROJECT_PATH, path: 'b.ts', kind: 'file' }],
    ['workspace-files:move-entry', { projectPath: PROJECT_PATH, path: 'a.ts', targetPath: 'c.ts' }],
    [
      'workspace-files:duplicate-entry',
      { projectPath: PROJECT_PATH, path: 'a.ts', targetPath: 'd.ts' },
    ],
    ['workspace-files:trash-entry', { projectPath: PROJECT_PATH, path: 'a.ts' }],
  ])('%s finishes and invalidates once started', async (channel, input) => {
    const gate: { release: () => void } = { release: () => {} }
    harness.hold = new Promise<void>((resolve) => {
      gate.release = resolve
    })
    const connection = new AbortController()
    const pending = call(channel, [input], connection.signal)
    const outcome = pending.then(
      () => 'answered',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1))

    connection.abort(new Error('The desktop app went away.'))
    await Promise.resolve()
    expect(harness.invalidated).toEqual([])
    gate.release()

    await expect(outcome).resolves.toBe('The desktop app went away.')
    await vi.waitFor(() => expect(harness.invalidated).toEqual([canonicalProject]))
  })

  it('changes nothing when the app went away before the change started', async () => {
    const connection = new AbortController()
    connection.abort(new Error('The desktop app went away.'))

    await expect(
      call(
        'workspace-files:trash-entry',
        [{ projectPath: PROJECT_PATH, path: 'a.ts' }],
        connection.signal,
      ),
    ).rejects.toThrow('The desktop app went away.')
    expect(harness.calls).toEqual([])
    expect(harness.invalidated).toEqual([])
  })
})
