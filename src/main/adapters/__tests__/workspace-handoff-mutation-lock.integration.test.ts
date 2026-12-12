import { GIT_LOCAL_MUTATION_WAIT_LIMIT_MS } from '../../services/git/git-mutation-bounds'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionWorkspaceHandoffService } from '../../ports/session-workspace-handoff-service'
import { runWithGitMutationLock } from '../../services/git/mutation-lock'
import type { BoundWorkspaceResource } from '../../store/session-details'
import { GitSessionWorkspaceHandoffServiceLive } from '../git-session-workspace-handoff-service'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { applyPendingHandoffSeed } from '../pi/agent-kernel/session-worktree-birth-support'
import { makeSessionControlTestLayer } from './sqlite-session-control-test-layer'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/** As a local mutation waits for another OpenWaggle process. */
const LOCK_WAIT = { waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS }

/** Long enough for an apply that does not wait to have written its files. */
const WOULD_HAVE_WRITTEN_MS = 1500

/*
 * OpenWaggle runs the Git mutations of one repository one at a time (the mutation lock, ADR
 * 0079): a commit, a revert, a worktree add or remove. The handoff's apply, the undo of a refused
 * one and the rollback wrote the index and the files of a checkout outside it.
 */
describe('a Workspace handoff and the other Git mutations of its repository', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const at = (...names: string[]) => path.join(repository, ...names)
  const edited = () => fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(at('src', 'e.txt'), 'two\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const capture = (workingPath: string, workspaceId: string) =>
    captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })

  /**
   * Starts `write` while another mutation of the repository, in its main checkout, is running.
   * Answers what the target's file held while that mutation still ran, and after both ended.
   */
  async function whileAnotherMutationRuns(write: () => Promise<unknown>) {
    let finishTheOther: () => void = () => undefined
    const otherCanFinish = new Promise<void>((resolve) => {
      finishTheOther = resolve
    })
    let otherStarted: () => void = () => undefined
    const otherIsRunning = new Promise<void>((resolve) => {
      otherStarted = resolve
    })
    const other = runWithGitMutationLock(
      repository,
      async () => {
        otherStarted()
        await otherCanFinish
      },
      LOCK_WAIT,
    )
    await otherIsRunning
    const writing = write()
    await new Promise((resolve) => setTimeout(resolve, WOULD_HAVE_WRITTEN_MS))
    const during = await edited()
    finishTheOther()
    await Promise.all([other, writing])
    return { during, after: await edited() }
  }

  it(
    'waits to apply until a running mutation has ended',
    async () => {
      const source = await capture(repository, 'lock-source')

      const held = await whileAnotherMutationRuns(() =>
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      )

      expect(held).toEqual({ during: 'one\n', after: 'two\n' })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'waits to roll back until a running mutation has ended',
    async () => {
      const source = await capture(repository, 'lock-source')
      const before = await capture(target, 'lock-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      const held = await whileAnotherMutationRuns(() =>
        restoreWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: before.snapshotRef,
        }),
      )

      expect(held).toEqual({ during: 'two\n', after: 'one\n' })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The apply is refused after it wrote (an ignore rule added after the capture) and is slow (a
  // filter that sleeps), so the other mutation asks for the lock while the apply holds it.
  it(
    'keeps another mutation waiting until a refused apply has put the target back',
    async () => {
      await fs.writeFile(at('private.txt'), 'private\n')
      const source = await capture(repository, 'lock-source')
      await fs.writeFile(at('.git', 'info', 'exclude'), 'private.txt\n')
      await fs.writeFile(at('.git', 'info', 'attributes'), 'e.txt filter=slow\n')
      await git(repository, ['config', 'filter.slow.clean', 'cat'])
      await git(repository, ['config', 'filter.slow.smudge', 'sleep 1; cat'])
      const order: string[] = []

      const applying = applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...source,
      }).catch((error: unknown) => {
        order.push(`refused: ${error instanceof Error ? error.message : String(error)}`)
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      const other = runWithGitMutationLock(
        repository,
        async () => {
          order.push(`the other mutation finds: "${await statusOf(target)}"`)
        },
        LOCK_WAIT,
      )
      await Promise.all([applying, other])

      expect(order).toEqual([
        'refused: Target Workspace did not match the handoff snapshot after apply.',
        'the other mutation finds: ""',
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "waits in a Session's worktree birth, which applies a pending seed",
    async () => {
      const source = await capture(repository, 'lock-source')
      const workspace: BoundWorkspaceResource = {
        id: 'workspace-lock',
        projectPath: repository,
        kind: 'managed-worktree',
        workingPath: target,
        lifecycleState: 'materializing',
        worktreeBranch: 'existing',
        worktreeBaseRef: null,
        worktreeStartFromOrigin: false,
        handoffSeedRef: source.snapshotRef,
        handoffSeedBaseRef: source.sourceHead,
        handoffSeedState: 'pending',
      }

      const held = await whileAnotherMutationRuns(() =>
        applyPendingHandoffSeed(repository, target, workspace),
      )

      expect(held).toEqual({ during: 'one\n', after: 'two\n' })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'waits in the handoff service the organization service applies and rolls back through',
    async () => {
      const source = await capture(repository, 'lock-source')
      const before = await capture(target, 'lock-target')
      const prepared = {
        transfer: 'deferred-existing',
        workspaceId: 'workspace-lock',
        projectPath: repository,
        sourceWorkingPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        snapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      } as const
      const layer = makeSessionControlTestLayer(
        path.join(temporaryRoot, 'lock.sqlite'),
        undefined,
        GitSessionWorkspaceHandoffServiceLive,
      )

      const held = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* SessionWorkspaceHandoffService
          const applied = yield* Effect.promise(() =>
            whileAnotherMutationRuns(() => Effect.runPromise(service.apply(prepared))),
          )
          const rolledBack = yield* Effect.promise(() =>
            whileAnotherMutationRuns(() => Effect.runPromise(service.rollback(prepared))),
          )
          return { applied, rolledBack }
        }).pipe(Effect.provide(layer)),
      )

      expect(held).toEqual({
        applied: { during: 'one\n', after: 'two\n' },
        rolledBack: { during: 'two\n', after: 'one\n' },
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
