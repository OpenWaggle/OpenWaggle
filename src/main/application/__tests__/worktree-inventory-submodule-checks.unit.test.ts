import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WorktreeUsage } from '@shared/types/worktree-usage'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { SettingsService } from '../../services/settings-service'

const RUNNING: Omit<WorktreeUsage, 'path'> = {
  sessions: [
    {
      sessionId: 'running',
      title: 'Running work',
      archived: false,
      archivedAt: null,
      running: true,
      owner: true,
    },
  ],
  blockers: [],
}
const TERMINAL: Omit<WorktreeUsage, 'path'> = {
  sessions: [],
  blockers: [{ kind: 'terminal', message: 'A terminal is open in it.' }],
}

vi.mock('../worktree-usage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../worktree-usage')>()),
  gatherWorktreeUsageFacts: () => Effect.succeed({ facts: {} }),
  usageOfWorktree: (worktreePath: string) => ({
    path: worktreePath,
    ...(worktreePath === '/managed/running'
      ? RUNNING
      : worktreePath === '/managed/terminal'
        ? TERMINAL
        : { sessions: [], blockers: [] }),
  }),
}))
vi.mock('../retained-workspace-preparation', () => ({
  listRetainedPreparation: () => Effect.succeed({ workspaces: [] }),
}))
vi.mock('../../services/git/session-worktree-path', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/git/session-worktree-path')>()
  return {
    ...actual,
    managedWorktreeRoot: () => '/managed',
    managedWorktreeRoots: () => ['/managed'],
  }
})

const { listWorktreeInventory } = await import('../worktree-inventory')

const CLEAN = Array.from({ length: 10 }, (_, index) => `/managed/clean-${String(index)}`)
const SPECIAL = ['/managed/unknown', '/managed/running', '/managed/terminal']
/** Checked too: a submodule's work is named beside the worktree's own changes. */
const READABLE = [...CLEAN, '/managed/dirty']
const UNCOMMITTED: Record<string, number | null> = { '/managed/dirty': 3, '/managed/unknown': null }

/** The list over ten clean worktrees, one with changes, and three the check must leave alone. */
async function inventoryCountingChecks() {
  const checked: string[] = []
  let inFlight = 0
  let mostInFlight = 0
  const layer = Layer.mergeAll(
    Layer.succeed(
      SettingsService,
      fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, projectPath: '/project' }) }),
    ),
    Layer.succeed(
      SessionWorkspaceResourceRepository,
      fromPartial({
        listManagedWorktreeRemovalCandidates: () =>
          Effect.succeed(
            [...READABLE, ...SPECIAL].map((workingPath) => ({
              id: workingPath,
              projectPath: '/project',
              workingPath,
            })),
          ),
      }),
    ),
    Layer.succeed(
      GitWorktreeService,
      fromPartial({
        list: () =>
          Effect.succeed({
            worktrees: [
              { path: '/project', isMain: true, branch: 'main', head: 'abc' },
              ...[...READABLE, ...SPECIAL].map((worktreePath) => ({
                path: worktreePath,
                isMain: false,
                branch: 'work',
                head: 'abc',
              })),
            ],
          }),
        countUncommittedChanges: (worktreePath: string) =>
          Effect.succeed(Object.hasOwn(UNCOMMITTED, worktreePath) ? UNCOMMITTED[worktreePath] : 0),
        countUnpublishedCommits: () => Effect.succeed(0),
        checkSubmoduleRemoval: (worktreePath: string) =>
          Effect.promise(async () => {
            checked.push(worktreePath)
            inFlight += 1
            mostInFlight = Math.max(mostInFlight, inFlight)
            await new Promise((resolve) => setTimeout(resolve, 5))
            inFlight -= 1
            return worktreePath === '/managed/clean-3'
              ? 'Submodule lib has uncommitted changes.'
              : null
          }),
      }),
    ),
  )
  const provided = listWorktreeInventory().pipe(Effect.provide(layer))
  const inventory = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof provided>, Error>, typeof provided>(provided),
  )
  return { inventory, checked, mostInFlight }
}

/*
 * The list asks removal's submodule check, which runs Git in every submodule of a worktree. Its
 * cost stays bounded: two worktrees at a time, and only for worktrees Git can read and nothing uses.
 */
describe('the submodule check of Settings > Worktrees', () => {
  it('checks two worktrees at a time', async () => {
    const { checked, mostInFlight } = await inventoryCountingChecks()

    expect(checked.toSorted()).toEqual(READABLE.toSorted())
    expect(mostInFlight).toBe(2)
  })

  it('leaves alone a worktree Git cannot read, and one in use', async () => {
    const { checked, inventory } = await inventoryCountingChecks()

    for (const worktreePath of SPECIAL) expect(checked).not.toContain(worktreePath)
    expect(inventory.entries.find((entry) => entry.path === '/managed/clean-3')).toMatchObject({
      group: 'decide',
      attention: [{ kind: 'submodule-work', message: 'Submodule lib has uncommitted changes.' }],
    })
  })
})
