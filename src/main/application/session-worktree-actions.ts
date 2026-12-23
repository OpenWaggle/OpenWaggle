import { match } from '@diegogbrisa/ts-match'
import {
  type SessionHostRefusalCode,
  sessionHostRefusal,
} from '@shared/domain/session-host-refusals'
import { SessionId } from '@shared/types/brand'
import type {
  SessionControlMutationRequest,
  SessionControlMutationResponse,
} from '@shared/types/session-control'
import type { SessionQuery } from '@shared/types/session-query'
import type {
  WorktreesListEntry,
  WorktreesListQueryOutcome,
} from '@shared/types/session-worktree-query'
import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import { sessionWorktreeBranch } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { worktreeReasons } from '../domain/worktree-inventory/worktree-attention-reasons'
import { describeWorkspaceGenerationMismatch } from '../domain/workspace-generation'
import { PlatformServicesLive, platformPath } from '../platform/platform-services'
import { isPlatformFailure } from '../platform/platform-file-errors'
import { GitWorktreeService } from '../ports/git-worktree-service'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { BOUNDED_TOOL_OUTPUT } from '../ports/session-repository'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import type { SessionWorktreeRequest } from '../ports/session-worktree-actions'
import { WorkspacePreparationService } from '../ports/workspace-preparation-service'
import { createHostUiWorktree, removeHostUiWorktree } from './host-ui-worktree-operation'
import { listWorktreeInventory } from './worktree-inventory'
import { hostWorktreeInventoryCache } from './worktree-inventory-background'
import { resolveWorktreeActionProject } from './worktree-action-project'
import { namesProject, projectScopeOf } from './worktree-action-scope'
import { createCanonicalizer } from './worktree-usage'

type WorktreesListQuery = Extract<SessionQuery, { readonly operation: 'worktrees-list' }>

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

function respond(
  request: Omit<SessionControlMutationRequest, 'command'>,
  outcome: SessionControlMutationResponse['outcome'],
) {
  const response: SessionControlMutationResponse = {
    contractVersion: request.contractVersion,
    requestId: request.requestId,
    idempotencyKey: request.idempotencyKey,
    replayed: false,
    outcome,
  }
  return response
}

/** The canonical paths of the project's linked worktrees, as Git lists them. */
function linkedWorktreesOf(projectPath: string) {
  return Effect.gen(function* () {
    const listed = yield* (yield* GitWorktreeService).list(projectPath)
    const canonical = createCanonicalizer()
    const linked = new Map<string, string>()
    for (const worktree of listed.worktrees) {
      if (worktree.isMain) continue
      linked.set(yield* Effect.promise(() => canonical(worktree.path)), worktree.path)
    }
    return { linked, canonical }
  })
}

function listedEntry(entry: WorktreeInventoryEntry) {
  const listed: WorktreesListEntry = {
    path: entry.path,
    branch: entry.branch,
    group: entry.group,
    attention: entry.attention,
    blockers: entry.blockers,
    reasons: worktreeReasons(entry),
    sessions: entry.sessions.map(({ sessionId, title, archived, running }) => ({
      sessionId,
      title,
      archived,
      running,
    })),
    uncommittedChangeCount: entry.uncommittedChangeCount,
    unpublishedCommitCount: entry.unpublishedCommitCount,
    ...(entry.reclaimableSpace
      ? { reclaimableBytes: entry.reclaimableSpace.reclaimableBytes }
      : {}),
  }
  return listed
}

/**
 * `worktrees-list`: one project's worktrees from the Settings > Worktrees inventory (ADR 0060),
 * as its warm cache holds them. Reclaimable space is the one already measured: listing never
 * measures a worktree.
 */
export function listProjectWorktrees(query: WorktreesListQuery) {
  return Effect.gen(function* () {
    const projectPath = yield* resolveWorktreeActionProject(query)
    const inventory = yield* hostWorktreeInventoryCache.readForUi()
    const { linked, canonical } = yield* linkedWorktreesOf(projectPath)
    const inScope = yield* projectScopeOf(projectPath, canonical)
    const worktrees: WorktreesListEntry[] = []
    for (const entry of inventory.entries) {
      if (!linked.has(yield* Effect.promise(() => canonical(entry.path)))) continue
      if (yield* inScope(entry)) worktrees.push(listedEntry(entry))
    }
    const outcome: WorktreesListQueryOutcome = {
      operation: 'worktrees-list',
      projectPath,
      worktrees,
      // Problems of other projects name their paths, which this caller may not reach.
      problems: inventory.problems.filter((problem) => namesProject(problem, projectPath)),
      ...(inventory.cachedAt === undefined ? {} : { checkedAt: inventory.cachedAt }),
    }
    return outcome
  })
}

function quotedTitles(entry: WorktreeInventoryEntry) {
  return entry.sessions
    .filter((session) => session.running || !session.archived)
    .map((session) => `“${session.title}”`)
    .join(', ')
}

function inUseMessage(entry: WorktreeInventoryEntry) {
  const titles = quotedTitles(entry)
  const lead = titles ? `${entry.path} is in use by ${titles}.` : `${entry.path} is in use.`
  return [lead, ...entry.blockers.map((blocker) => blocker.message)].join(' ')
}

function needsDecisionMessage(entry: WorktreeInventoryEntry) {
  return [
    `${entry.path} needs a decision before it can be removed, so it was kept.`,
    ...worktreeReasons(entry),
    'Settings > Worktrees can remove it once a person decides.',
  ].join(' ')
}

function removeSafeWorktree(entry: WorktreeInventoryEntry) {
  // Removal and its cleanup are one step: a caller that goes away cannot stop it half-way.
  return Effect.uninterruptible(
    removeHostUiWorktree(entry.projectPath, { path: entry.path }).pipe(
      Effect.catch((error) =>
        Effect.succeed({ ok: false, code: 'unknown', message: errorMessage(error) } as const),
      ),
    ),
  )
}

/**
 * `worktree-remove`: removes one worktree of the project only when a fresh read of the worktree
 * inventory finds it Safe to remove, through the removal Settings uses (which checks every
 * blocker again), and never with force. Anything else is refused with the reasons it was kept.
 */
export function removeProjectWorktree(request: SessionWorktreeRequest<'worktree-remove'>) {
  return Effect.gen(function* () {
    const { command } = request
    const refuse = (code: SessionHostRefusalCode, message: string) =>
      respond(request, {
        operation: 'worktree-remove',
        effect: 'rejected',
        path: command.path,
        ...sessionHostRefusal(code),
        message,
      })
    if (!platformPath().isAbsolute(command.path)) {
      return refuse('invalid_target', `Give the worktree's absolute path, not ${command.path}.`)
    }
    const projectPath = yield* resolveWorktreeActionProject(command)
    const { linked, canonical } = yield* linkedWorktreesOf(projectPath)
    const registeredPath = linked.get(yield* Effect.promise(() => canonical(command.path)))
    if (registeredPath === undefined) {
      return refuse('worktree_not_found', `${command.path} is not a worktree of ${projectPath}.`)
    }
    const inventory = yield* listWorktreeInventory(Date.now(), { onlyPath: registeredPath })
    const entry = inventory.entries.find((candidate) => candidate.path === registeredPath)
    const inScope = yield* projectScopeOf(projectPath, canonical)
    if (entry !== undefined && !(yield* inScope(entry))) {
      return refuse('worktree_not_found', `${command.path} is not a worktree of ${projectPath}.`)
    }
    if (entry === undefined) {
      return refuse(
        'worktree_not_found',
        `${registeredPath} is not in the worktree inventory, which lists the worktrees OpenWaggle made and every worktree of the open project.`,
      )
    }
    return yield* match(entry.group)
      .with('in-use', () => Effect.succeed(refuse('worktree_in_use', inUseMessage(entry))))
      .with('decide', () =>
        Effect.succeed(refuse('worktree_needs_decision', needsDecisionMessage(entry))),
      )
      .with('safe', () =>
        removeSafeWorktree(entry).pipe(
          Effect.map((result) =>
            result.ok
              ? respond(request, {
                  operation: 'worktree-remove',
                  effect: 'worktree-removed',
                  projectPath: entry.projectPath,
                  path: entry.path,
                  branch: entry.branch,
                })
              : refuse('worktree_removal_failed', result.message),
          ),
        ),
      )
      .exhaustive()
  })
}

/**
 * Whether anything is at the path: a folder, a file, a broken link, or something on the way to it
 * that the path cannot be read through. Only a path that is not there at all is free.
 */
function somethingAt(candidate: string) {
  return FileSystem.FileSystem.use((fs) => fs.lstat(candidate)).pipe(
    Effect.as(true),
    Effect.catch((error) => Effect.succeed(!isPlatformFailure(error, 'NotFound'))),
    Effect.provide(PlatformServicesLive),
  )
}

const RECOVERY =
  'If the original folder still exists somewhere else, put it back at that path. Otherwise commit or copy out what you need from that folder, delete it, and call worktree_recreate again, or use handoff to move the Session to a new worktree. Nothing was changed.'

/** Why something at a Session's worktree path keeps it from being made again. */
function occupiedMessage(workspace: {
  readonly id: string
  readonly projectPath: string
  readonly workingPath: string
}) {
  return Effect.gen(function* () {
    const preparation = yield* WorkspacePreparationService
    const check = yield* preparation
      .inspectWorkspaceGeneration({
        workspaceId: workspace.id,
        projectPath: workspace.projectPath,
        workspacePath: workspace.workingPath,
      })
      .pipe(Effect.catch(() => Effect.succeed(null)))
    if (check?.status === 'current') {
      return `The Session's worktree is already at ${workspace.workingPath}; there is nothing to recreate.`
    }
    const problem =
      check === null
        ? `${workspace.workingPath} already holds something`
        : describeWorkspaceGenerationMismatch(check).problem
    return `${problem}, so the Session's worktree was not recreated. ${RECOVERY}`
  })
}

/**
 * `worktree-recreate`: makes a Session's managed worktree again at its recorded path, as the
 * composer's Recreate worktree does, on the Session's own branch. Only when nothing is at the
 * path: anything there is refused untouched, with what to do about it. Never deletes anything.
 */
export function recreateSessionWorktree(request: SessionWorktreeRequest<'worktree-recreate'>) {
  return Effect.gen(function* () {
    const { sessionId } = request.command
    const refuse = (code: SessionHostRefusalCode, message: string) =>
      respond(request, {
        operation: 'worktree-recreate',
        effect: 'rejected',
        sessionId,
        ...sessionHostRefusal(code),
        message,
      })
    const workspace = yield* (yield* SessionWorkspaceResourceRepository).getBound(
      SessionId(sessionId),
    )
    if (workspace?.kind !== 'managed-worktree') {
      return refuse(
        'session_not_in_managed_worktree',
        'This Session does not work in a managed worktree, so there is none to recreate.',
      )
    }
    if (workspace.pending) {
      return refuse(
        'workspace_unavailable',
        "This Session's worktree has not been made yet: its next Run makes it.",
      )
    }
    if (yield* somethingAt(workspace.workingPath)) {
      return refuse('worktree_path_occupied', yield* occupiedMessage(workspace))
    }
    const session = yield* (yield* SessionProjectionRepository).getOptional(
      SessionId(sessionId),
      BOUNDED_TOOL_OUTPUT,
    )
    // The composer's base ref: the one recorded for the Session, else the project's current one.
    const baseRef = session?.worktreeBaseRef?.trim() || 'HEAD'
    const result = yield* createHostUiWorktree(workspace.projectPath, {
      path: workspace.workingPath,
      branch: sessionWorktreeBranch(sessionId),
      baseRef,
      sessionId,
    })
    return result.ok
      ? respond(request, {
          operation: 'worktree-recreate',
          effect: 'worktree-recreated',
          sessionId,
          path: result.path,
        })
      : refuse('worktree_recreate_failed', result.message)
  })
}
