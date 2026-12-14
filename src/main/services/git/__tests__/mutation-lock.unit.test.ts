import { GIT_LOCAL_MUTATION_WAIT_LIMIT_MS } from '../git-mutation-bounds'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  refusedGitMutation,
  runWithGitMutationLock,
  runWithGitNetworkLock,
  withGitMutationLock,
} from '../mutation-lock'

/** As a local mutation waits for another OpenWaggle process. */
const LOCK_WAIT = { waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS }

/**
 * A folder of the test's own, which is no repository: these cases are about the order of one
 * process's own operations, and the repository this suite runs in has a lock file other
 * processes take.
 */
const ownFolders: string[] = []
async function ownFolder() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-mutation-order-'))
  ownFolders.push(folder)
  return folder
}

/** The lock as a mutation that answers `{ ok, code, message }` takes it. */
function locked<A, E>(workingPath: string, effect: Effect.Effect<A, E>) {
  return withGitMutationLock(workingPath, effect, { ...LOCK_WAIT, refused: refusedGitMutation })
}

describe('withGitMutationLock', () => {
  afterEach(async () => {
    await Promise.all(ownFolders.splice(0).map((folder) => fs.rm(folder, { recursive: true })))
  })

  it('does not make a local mutation wait for a stalled background network operation', async () => {
    const workingPath = await ownFolder()
    const events: string[] = []
    let releaseNetwork: (() => void) | undefined
    const networkGate = new Promise<void>((resolve) => {
      releaseNetwork = resolve
    })
    let markStarted: (() => void) | undefined
    const networkStarted = new Promise<void>((resolve) => {
      markStarted = resolve
    })

    const network = runWithGitNetworkLock(workingPath, async () => {
      events.push('network:start')
      markStarted?.()
      await networkGate
      events.push('network:end')
    })
    await networkStarted
    await runWithGitMutationLock(
      workingPath,
      async () => {
        events.push('mutation')
      },
      LOCK_WAIT,
    )

    expect(events).toEqual(['network:start', 'mutation'])
    releaseNetwork?.()
    await network
    expect(events).toEqual(['network:start', 'mutation', 'network:end'])
  })

  it('serializes mutations of the same canonical working path', async () => {
    const events: string[] = []
    let releaseFirst: (() => void) | undefined
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let firstStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    const workingPath = await ownFolder()

    const first = Effect.runPromise(
      locked(
        workingPath,
        Effect.promise(async () => {
          events.push('first:start')
          firstStarted?.()
          await firstGate
          events.push('first:end')
        }),
      ),
    )
    await started
    const second = Effect.runPromise(
      locked(
        workingPath,
        Effect.sync(() => {
          events.push('second')
        }),
      ),
    )

    await Promise.resolve()
    expect(events).toEqual(['first:start'])
    releaseFirst?.()
    await Promise.all([first, second])
    expect(events).toEqual(['first:start', 'first:end', 'second'])
  })

  it('releases the working-path lock when a mutation fails', async () => {
    const workingPath = await ownFolder()
    await expect(
      Effect.runPromise(locked(workingPath, Effect.fail(new Error('mutation failed')))),
    ).rejects.toThrow('mutation failed')

    await expect(Effect.runPromise(locked(workingPath, Effect.succeed('recovered')))).resolves.toBe(
      'recovered',
    )
  })

  it('serializes different opened folders inside the same checkout', async () => {
    const checkout = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-git-lock-'))
    const firstFolder = path.join(checkout, 'packages', 'first')
    const secondFolder = path.join(checkout, 'packages', 'second')
    await fs.mkdir(path.join(checkout, '.git'))
    await fs.mkdir(firstFolder, { recursive: true })
    await fs.mkdir(secondFolder, { recursive: true })
    const events: string[] = []
    let releaseFirst: (() => void) | undefined
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    try {
      const first = Effect.runPromise(
        locked(
          firstFolder,
          Effect.promise(async () => {
            events.push('first:start')
            await firstGate
            events.push('first:end')
          }),
        ),
      )
      await vi.waitFor(() => expect(events).toEqual(['first:start']))
      const second = Effect.runPromise(
        locked(
          secondFolder,
          Effect.sync(() => events.push('second')),
        ),
      )

      await Promise.resolve()
      expect(events).toEqual(['first:start'])
      releaseFirst?.()
      await Promise.all([first, second])
      expect(events).toEqual(['first:start', 'first:end', 'second'])
    } finally {
      await fs.rm(checkout, { recursive: true, force: true })
    }
  })

  it('serializes mutations across linked worktrees through their common Git directory', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-linked-lock-'))
    const repository = path.join(root, 'repository')
    const linked = path.join(root, 'linked')
    const linkedGitDir = path.join(repository, '.git', 'worktrees', 'linked')
    await fs.mkdir(linkedGitDir, { recursive: true })
    await fs.mkdir(linked, { recursive: true })
    await fs.writeFile(path.join(linked, '.git'), `gitdir: ${linkedGitDir}\n`)
    await fs.writeFile(path.join(linkedGitDir, 'commondir'), '../..\n')
    const events: string[] = []
    let releaseFirst: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    try {
      const first = Effect.runPromise(
        locked(
          repository,
          Effect.promise(async () => {
            events.push('repository:start')
            await gate
            events.push('repository:end')
          }),
        ),
      )
      await vi.waitFor(() => expect(events).toEqual(['repository:start']))
      const second = Effect.runPromise(
        locked(
          linked,
          Effect.sync(() => events.push('linked')),
        ),
      )
      await Promise.resolve()
      expect(events).toEqual(['repository:start'])
      releaseFirst?.()
      await Promise.all([first, second])
      expect(events).toEqual(['repository:start', 'repository:end', 'linked'])
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
