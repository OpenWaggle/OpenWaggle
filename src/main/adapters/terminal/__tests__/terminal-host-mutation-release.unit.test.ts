import { promises as fs } from 'node:fs'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  OWNER,
  open,
  service,
  settle,
  setupTerminalServiceActionsTest,
  spawn,
  teardownTerminalServiceActionsTest,
  workDirA,
} from './terminal-service-actions-test-harness'

// Terminals run in the Session Host since revision 34 (ADR 0079), so a Host mutation fences them
// in process: no desktop bridge round trip sits between the mutation and the next open.
describe('Host mutation completion and real terminal admission', () => {
  beforeEach(setupTerminalServiceActionsTest)
  afterEach(teardownTerminalServiceActionsTest)

  it('refuses to spawn while the owner mutation holds its fence, then admits a reopen at once', async () => {
    await open(workDirA)
    await settle()
    const allowRelease = Promise.withResolvers<void>()
    let completed = false
    const mutation = Effect.runPromise(
      service.runWithMutationFence(
        { kind: 'owner', ownerKey: OWNER },
        service
          .closeAllForOwner(OWNER, false)
          .pipe(Effect.andThen(Effect.promise(() => allowRelease.promise))),
      ),
    ).then(() => {
      completed = true
    })
    try {
      await settle()
      await expect(open(workDirA)).resolves.toMatchObject({ running: false })
      expect(service.records.size).toBe(0)
      expect(completed).toBe(false)
      expect(spawn).toHaveBeenCalledOnce()

      allowRelease.resolve()
      await mutation
      await expect(open(workDirA)).resolves.toMatchObject({ running: true })
      await settle()
      expect(spawn).toHaveBeenCalledTimes(2)
      expect((await fs.stat(workDirA)).isDirectory()).toBe(true)
    } finally {
      allowRelease.resolve()
      await mutation
      await Effect.runPromise(service.closeAll())
    }
  })
})
