import type { DesktopServiceCommand } from '@shared/types/desktop-service'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'

vi.mock('node-pty', () => {
  throw new Error('Offline cleanup must never load node-pty')
})
vi.mock('electron', () => {
  throw new Error('Offline cleanup must never load Electron')
})

import { makeOfflineDesktopCleanupExecutor } from '../offline-desktop-cleanup'

describe('offline desktop cleanup under broker ownership proof', () => {
  it('accepts an owner browser deletion without constructing a native runtime', async () => {
    const execute = makeOfflineDesktopCleanupExecutor()
    await expect(
      Effect.runPromise(
        execute({ service: 'browser', operation: 'deleteOwner', ownerKey: 'worker' }),
      ),
    ).resolves.toEqual({ service: 'browser', operation: 'deleteOwner', value: null })
  })

  it('reports that nothing native exists for presence inspections', async () => {
    await expect(
      Effect.runPromise(
        makeOfflineDesktopCleanupExecutor()({
          service: 'browser',
          operation: 'inspectOwner',
          ownerKey: 'worker',
        }),
      ),
    ).resolves.toEqual({
      service: 'browser',
      operation: 'inspectOwner',
      value: { registered: false, previews: 0 },
    })
  })

  it('refuses an empty owner scope', async () => {
    await expect(
      Effect.runPromise(
        makeOfflineDesktopCleanupExecutor()({
          service: 'browser',
          operation: 'deleteOwner',
          ownerKey: ' ',
        }),
      ),
    ).rejects.toThrow('owner is required')
  })

  const scope = { sessionId: SessionId('worker'), workingPath: '/repo/worktree' }
  const unsupportedCommands: readonly DesktopServiceCommand[] = [
    { service: 'browser', operation: 'status', scope, input: {} },
    { service: 'browser', operation: 'snapshot', scope, input: {} },
  ]
  it.each(unsupportedCommands)(
    'rejects unsupported offline operation $operation',
    async (command: DesktopServiceCommand) => {
      await expect(
        Effect.runPromise(makeOfflineDesktopCleanupExecutor()(command)),
      ).rejects.toThrow()
    },
  )
})
