import type { GitWorktreeInfo, GitWorktreeListResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import {
  type ReadyManagedWorktreeMetadata,
  SessionWorkspaceResourceRepository,
} from '../ports/session-workspace-resource-repository'
import { listWorktrees } from '../services/git/git-host-operations'
import { scheduleWorktreePrewarm } from '../services/git/worktree-warm-pool'
import { SettingsService } from '../services/settings-service'
import { createCanonicalizer } from './worktree-usage'

const logger = createLogger('host-ui-worktree-list')
const EMPTY_ROWS: readonly ReadyManagedWorktreeMetadata[] = []

/**
 * Lists Git worktrees for `projectPath` and attaches OpenWaggle's managed `workspaceId` and
 * `lastUsedAt` recency timestamp onto ready, non-prunable managed worktrees belonging to
 * `projectPath` so the composer can offer "Previous worktree" and existing-worktree reuse.
 */
export function listWorktreesWithWorkspaceMetadata(projectPath: string) {
  return Effect.gen(function* () {
    const listed = yield* listWorktrees(projectPath)
    const settingsOption = yield* Effect.serviceOption(SettingsService)
    if (settingsOption._tag === 'Some') {
      const settings = yield* settingsOption.value
        .get()
        .pipe(Effect.catch(() => Effect.succeed(null)))
      if (settings?.fastWorktreeCheckout && settings.defaultWorkspaceKind === 'worktree') {
        scheduleWorktreePrewarm({
          projectPath,
          configuredRoot: settings.worktreesDirectory,
        })
      }
    }
    const repoOption = yield* Effect.serviceOption(SessionWorkspaceResourceRepository)
    const listReady =
      repoOption._tag === 'Some' ? repoOption.value.listReadyManagedWorktreesForProject : undefined
    if (!listReady) return listed

    const rows = yield* listReady(projectPath).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('Could not load managed worktree metadata for composer', {
            projectPath,
            error: error instanceof Error ? error.message : String(error),
          })
          return EMPTY_ROWS
        }),
      ),
    )
    if (rows.length === 0) return listed

    const canonical = createCanonicalizer()
    const entries = yield* Effect.promise(() =>
      Promise.all(rows.map(async (row) => [await canonical(row.workingPath), row] as const)),
    )
    const byPath = new Map(entries)
    const enriched: GitWorktreeInfo[] = yield* Effect.promise(() =>
      Promise.all(
        listed.worktrees.map(async (worktree) => {
          if (worktree.isMain || worktree.prunable) return worktree
          const match = byPath.get(await canonical(worktree.path))
          if (!match) return worktree
          return { ...worktree, workspaceId: match.id, lastUsedAt: match.lastUsedAt }
        }),
      ),
    )
    return { worktrees: enriched } satisfies GitWorktreeListResult
  })
}
