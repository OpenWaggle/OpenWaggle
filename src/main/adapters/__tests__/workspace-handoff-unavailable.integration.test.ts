import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import {
  type DeferredExistingWorkspaceHandoff,
  SessionWorkspaceHandoffPreparationError,
  SessionWorkspaceHandoffService,
  type SessionWorkspaceHandoffServiceShape,
} from '../../ports/session-workspace-handoff-service'
import { GitSessionWorkspaceHandoffServiceLive } from '../git-session-workspace-handoff-service'
import { GitWorktreeServiceLive } from '../git-worktree-service'
import { createGitWorktree, removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import type * as WorkspaceHandoffModule from '../git/workspace-handoff-module'
import {
  WORKSPACE_HANDOFF_UNAVAILABLE,
  WORKTREE_CHECKS_UNAVAILABLE,
} from '../git/workspace-handoff-module'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

/*
 * A damaged install: the emitted handoff module, which holds the worktree removal checks, cannot
 * be loaded. Every removal check keeps the worktree with a sentence, as unread submodules do, and a
 * handoff moves nothing and says why (#616).
 */
vi.mock('../git/workspace-handoff-module', async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceHandoffModule>()
  return {
    ...actual,
    loadWorkspaceHandoff: () =>
      Promise.reject(new Error("Cannot find module '/app/out/main/workspace-handoff-module.js'")),
  }
})

const KEPT = { ok: false, code: 'dirty-worktree', message: WORKTREE_CHECKS_UNAVAILABLE }

describe('a worktree removal when the worktree checks cannot be loaded', () => {
  let temporaryRoot = ''
  let repository = ''
  let worktree = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    worktree = path.join(temporaryRoot, 'linked')
    await git(repository, ['worktree', 'add', '-b', 'linked', worktree, 'HEAD'])
  })

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true })
  })

  it.each([
    ['a removal', {}],
    ['a removal past its lock only', { force: true, lockOnly: true }],
  ])(
    'keeps the worktree with a sentence on %s',
    async (_kind, options) => {
      const payload = { path: worktree, ...options }

      await expect(validateGitWorktreeRemoval(repository, payload)).resolves.toEqual(KEPT)
      await expect(removeGitWorktree(repository, payload)).resolves.toEqual(KEPT)
      expect((await stat(worktree)).isDirectory()).toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'answers the Settings check with the sentence',
    async () => {
      const refusal = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* GitWorktreeService
          return yield* service.checkSubmoduleRemoval(worktree)
        }).pipe(Effect.provide(GitWorktreeServiceLive)),
      )

      expect(refusal).toBe(WORKTREE_CHECKS_UNAVAILABLE)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // An explicit force asks for no check, so it removes the worktree as it does with unread
  // submodules.
  it(
    'removes the worktree on an explicit force',
    async () => {
      const removed = await removeGitWorktree(repository, { path: worktree, force: true })

      expect(removed).toMatchObject({ ok: true })
      await expect(stat(worktree)).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

describe('a worktree birth when the handoff module cannot be loaded', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true })
  })

  const birth = (withoutLfsDownloads: boolean) => {
    const worktree = path.join(temporaryRoot, 'born')
    return {
      worktree,
      created: createGitWorktree(
        repository,
        { baseRef: 'HEAD', branch: 'born', path: worktree },
        { withoutLfsDownloads },
      ),
    }
  }

  // The regression: the add ran first and the LFS step then failed to load, which left a worktree
  // whose LFS files were pointers and a branch nothing used.
  it(
    "refuses a handoff's worktree before Git writes anything, with the sentence",
    async () => {
      const { worktree, created } = birth(true)

      await expect(created).resolves.toEqual({
        ok: false,
        code: 'unknown',
        message: WORKSPACE_HANDOFF_UNAVAILABLE,
      })
      await expect(stat(worktree)).rejects.toThrow()
      expect(await git(repository, ['branch', '--list', 'born'])).toBe('')
      expect(await git(repository, ['worktree', 'list', '--porcelain'])).not.toContain(worktree)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'makes a worktree that needs no LFS step, which the module does not hold',
    async () => {
      const { worktree, created } = birth(false)

      await expect(created).resolves.toMatchObject({ ok: true, path: worktree })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

describe('a Workspace handoff when the handoff module cannot be loaded', () => {
  const PREPARED: DeferredExistingWorkspaceHandoff = {
    transfer: 'deferred-existing',
    workspaceId: 'target',
    projectPath: '/project',
    sourceWorkingPath: '/project',
    workingPath: '/project-target',
    sourceHead: 'head',
    snapshotRef: 'refs/openwaggle/workspace-handoffs/source',
    targetSnapshotRef: 'refs/openwaggle/workspace-handoffs/target',
  }

  const HANDOFF_SERVICE = GitSessionWorkspaceHandoffServiceLive.pipe(
    Layer.provide(Layer.succeed(SqlClient.SqlClient, fromPartial({}))),
  )

  /** What `run` answers of the handoff service, which runs over no database. */
  function withService<A, E>(
    run: (service: SessionWorkspaceHandoffServiceShape) => Effect.Effect<A, E>,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        return yield* run(yield* SessionWorkspaceHandoffService)
      }).pipe(Effect.provide(HANDOFF_SERVICE)),
    )
  }

  const failureOf = <A, E>(
    run: (service: SessionWorkspaceHandoffServiceShape) => Effect.Effect<A, E>,
  ) => withService((service) => Effect.flip(run(service)))

  it.each([
    ['prepare', 'workspace_snapshot_failed'],
    ['apply', 'workspace_target_transfer_failed'],
  ] as const)('refuses to %s before it writes, with the sentence', async (step, code) => {
    const refused = await failureOf((service) =>
      step === 'prepare' ? service.prepare(fromPartial({})) : service.apply(PREPARED),
    )

    expect(refused).toBeInstanceOf(SessionWorkspaceHandoffPreparationError)
    expect(refused).toMatchObject({ code, targetUntouched: true })
    expect(Reflect.get(refused, 'cause')).toMatchObject({ message: WORKSPACE_HANDOFF_UNAVAILABLE })
  })

  it('fails a rollback with the sentence', async () => {
    const failed = await failureOf((service) => service.rollback(PREPARED))

    expect(failed).toMatchObject({ message: WORKSPACE_HANDOFF_UNAVAILABLE })
  })

  it('completes without releasing the snapshots, which nothing reads', async () => {
    const completed = await withService((service) => service.complete(PREPARED, true))

    expect(completed).toBeUndefined()
  })
})
