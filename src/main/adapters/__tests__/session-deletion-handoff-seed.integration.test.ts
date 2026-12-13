import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../../store/session-details'
import { runStoreEffect } from '../../store/store-runtime'
import { captureWorkspaceHandoffSeed } from '../git/workspace-handoff-snapshot'
import {
  ALL_GONE,
  deleteSession,
  deletionRows,
  recoverPendingDeletions,
  sessionInWorktree,
} from './session-deletion-worktree.test-support'
import {
  git,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  TEST_IDENTITY,
} from './workspace-handoff-git.test-support'

const state = vi.hoisted(() => ({ userDataDir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

/** A Git child's limit in a local mutation, five minutes in the product. */
const RELEASE_LIMIT_MS = vi.hoisted(() => 5_000)
/** How long the hanging hook waits: well past the limit, and inside the test's time. */
const HOOK_WAIT_SECONDS = 30

vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()),
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS: RELEASE_LIMIT_MS,
}))

const logged = vi.hoisted(() => {
  const lines: { level: string; message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, data: unknown) => logged.lines.push({ level: 'warn', message, data }),
    error: (message: string, data: unknown) => logged.lines.push({ level: 'error', message, data }),
  }),
}))

/*
 * PR #610 round 8 review B, note 1. A handoff into a New worktree is deferred to the first send:
 * until then the planned worktree's row names the snapshot it will start from, kept alive by a
 * ref in the project's repository. Deleting the Session dropped the row and left the ref, and so
 * did the Host's forgetting of a leftover row when it starts.
 */
describe('deleting a Session whose planned worktree waits for a handoff', () => {
  let project = ''

  beforeEach(async () => {
    state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-seed-')))
    project = path.join(state.userDataDir, 'project')
    logged.lines.length = 0
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.mkdir(project)
    await git(project, ['init', '--quiet', '-b', 'main'])
    await fs.writeFile(path.join(project, 'work.txt'), 'committed\n')
    await git(project, ['add', '.'])
    await git(project, [...TEST_IDENTITY, 'commit', '--quiet', '-m', 'first'])
  })

  afterEach(async () => {
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.rm(state.userDataDir, { recursive: true, force: true })
  })

  /** A Session moved to a New worktree with work to carry, and nothing sent since. */
  async function sessionWaitingForHandoff(name: string) {
    const waiting = await sessionInWorktree({
      project,
      root: state.userDataDir,
      name,
      lifecycle: 'pending',
    })
    await fs.writeFile(path.join(project, 'work.txt'), `work of ${name}\n`)
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: project,
      workingPath: project,
      workspaceId: waiting.workspaceId,
    })
    await runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          UPDATE workspace_resources
          SET handoff_seed_ref = ${seed.snapshotRef}, handoff_seed_base_ref = ${seed.sourceHead},
              handoff_seed_state = ${'pending'}
          WHERE id = ${waiting.workspaceId}
        `
      }),
    )
    return { ...waiting, snapshotRef: seed.snapshotRef }
  }

  /** Git cannot delete a ref while its lock file is there. */
  async function makeUnreleasable(snapshotRef: string) {
    await fs.writeFile(path.join(project, '.git', `${snapshotRef}.lock`), '')
  }

  /**
   * The release's `update-ref -d` runs the project's `reference-transaction` hook, which waits
   * here as a hook that asks for input, or a folder that does not answer, would.
   */
  async function makeReleaseHang() {
    const hook = path.join(project, '.git', 'hooks', 'reference-transaction')
    await fs.writeFile(hook, `#!/bin/sh\nsleep ${String(HOOK_WAIT_SECONDS)}\n`, { mode: 0o755 })
  }

  /** Runs `work`, and answers how long it took. */
  async function timed(work: () => Promise<unknown>) {
    const started = Date.now()
    await work()
    return Date.now() - started
  }

  function notReleased(snapshotRef: string) {
    return {
      level: 'warn',
      message: 'Could not release the handoff snapshot of a planned worktree that was deleted',
      data: {
        projectPath: project,
        snapshotRef,
        error: expect.stringContaining('Releasing Workspace handoff snapshot failed'),
      },
    }
  }

  it(
    'releases the snapshot with the planned worktree',
    async () => {
      const waiting = await sessionWaitingForHandoff('waiting')
      await expect(openWaggleRefs(project)).resolves.toBe(waiting.snapshotRef)

      await deleteSession(waiting.sessionId)

      await expect(deletionRows(waiting.sessionId, waiting.workspaceId)).resolves.toEqual(ALL_GONE)
      await expect(openWaggleRefs(project)).resolves.toBe('')
      expect(logged.lines).toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps the snapshot of a planned worktree that another Session is bound to',
    async () => {
      const waiting = await sessionWaitingForHandoff('shared')
      const peer = await createSession({ projectPath: project, piSessionId: 'peer' })
      await runStoreEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
            VALUES (${peer.id}, ${waiting.workspaceId}, ${Date.now()})`
        }),
      )

      await deleteSession(waiting.sessionId)

      await expect(openWaggleRefs(project)).resolves.toBe(waiting.snapshotRef)
      expect(logged.lines).toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'deletes the Session all the same when the snapshot cannot be released, and says so in the log',
    async () => {
      const waiting = await sessionWaitingForHandoff('locked')
      await makeUnreleasable(waiting.snapshotRef)

      await deleteSession(waiting.sessionId)

      await expect(deletionRows(waiting.sessionId, waiting.workspaceId)).resolves.toEqual(ALL_GONE)
      await expect(openWaggleRefs(project)).resolves.toBe(waiting.snapshotRef)
      expect(logged.lines).toEqual([notReleased(waiting.snapshotRef)])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // PR #610 round 9: the release took no mutation lock, and its Git had no limit either.
  it(
    'deletes the Session when the release hangs, once Git is stopped at its limit',
    async () => {
      const waiting = await sessionWaitingForHandoff('hanging')
      await makeReleaseHang()

      const took = await timed(() => deleteSession(waiting.sessionId))

      expect(took).toBeLessThan((HOOK_WAIT_SECONDS * 1_000) / 2)
      await expect(deletionRows(waiting.sessionId, waiting.workspaceId)).resolves.toEqual(ALL_GONE)
      expect(logged.lines).toEqual([notReleased(waiting.snapshotRef)])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  describe('left by a deletion from before that deleted the Workspace too', () => {
    /** What that deletion left: the planned worktree's row with its snapshot, and no Session. */
    async function leftByAnOldDeletion(name: string) {
      const left = await sessionWaitingForHandoff(name)
      await runStoreEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`DELETE FROM session_workspace_bindings WHERE session_id = ${left.sessionId}`
          yield* sql`DELETE FROM sessions WHERE id = ${left.sessionId}`
        }),
      )
      return left
    }

    it(
      'has its snapshot released when the Host starts',
      async () => {
        const left = await leftByAnOldDeletion('left')

        await recoverPendingDeletions()

        await expect(deletionRows(left.sessionId, left.workspaceId)).resolves.toEqual(ALL_GONE)
        await expect(openWaggleRefs(project)).resolves.toBe('')
        expect(logged.lines).toEqual([])
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'is forgotten all the same when its snapshot cannot be released',
      async () => {
        const left = await leftByAnOldDeletion('left-locked')
        await makeUnreleasable(left.snapshotRef)

        await recoverPendingDeletions()

        await expect(deletionRows(left.sessionId, left.workspaceId)).resolves.toEqual(ALL_GONE)
        expect(logged.lines).toEqual([notReleased(left.snapshotRef)])
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'is forgotten when the release hangs, once Git is stopped at its limit',
      async () => {
        const left = await leftByAnOldDeletion('left-hanging')
        await makeReleaseHang()

        const took = await timed(() => recoverPendingDeletions())

        expect(took).toBeLessThan((HOOK_WAIT_SECONDS * 1_000) / 2)
        await expect(deletionRows(left.sessionId, left.workspaceId)).resolves.toEqual(ALL_GONE)
        expect(logged.lines).toEqual([notReleased(left.snapshotRef)])
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})
