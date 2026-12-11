import { existsSync } from 'node:fs'
import { SESSION_WORKTREE_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { createLogger } from '../../../logger'
import { resolveSessionWorktreeBranch } from '../../../services/git/session-branch-resolution'
import { resolveWorkspaceWorktreePath } from '../../../services/git/session-worktree-path'
// ponytail: direct store import (persistence); route through a session port if the Pi adapter grows more store touchpoints.
import {
  adoptSessionWorktreeForSetup,
  type BoundWorkspaceResource,
  getBoundWorkspaceResource,
  resetSessionWorktreeSetup,
  setSessionWorktree,
} from '../../../store/session-details'
import { createGitWorktree } from '../../git/worktree'
import { resolveFreshWorktreeBaseRef } from './session-branch-freshness'
import { requireSessionProjectPath, resolveLocalWorkingPath } from './session-manager'
import { validateWorkspaceBirthAuthority } from './session-worktree-birth-authority'
import {
  applyPendingHandoffSeed,
  fallbackWorkspace,
  isWorktreeOf,
  releaseAppliedHandoffSeed,
} from './session-worktree-birth-support'
import {
  dispatchPendingSessionWorktreeSetup,
  type SessionWorktreeSetupDispatchOptions,
} from './session-worktree-setup-dispatch'

const logger = createLogger('session-worktree-birth')

/** Serialize birth per session so concurrent runs (classic + waggle, double-send) can't race. */
const birthInFlight = new Map<string, Promise<string>>()

type SessionWorktreeBirthOptions = SessionWorktreeSetupDispatchOptions

export async function ensureSessionWorktreeProjectPath(
  session: SessionDetail,
  options: SessionWorktreeBirthOptions = {},
): Promise<string> {
  const primaryPath = requireSessionProjectPath(session)
  if (session.workspaceKind !== 'worktree') return resolveLocalWorkingPath(session, primaryPath)
  const workspace =
    (await getBoundWorkspaceResource(session.id)) ?? fallbackWorkspace(session, primaryPath)
  const key = workspace.id
  const existing = birthInFlight.get(key)
  if (existing) {
    try {
      return await existing
    } catch (error) {
      options.signal?.throwIfAborted()
      if (!(error instanceof Error) || error.name !== 'AbortError') throw error
      /*
       * A replacement send must not inherit the cancelled run's signal. Once the
       * shared birth settles, retry under this caller's still-live signal. The
       * deterministic path check below makes this safe even if Git completed the
       * add just before the old caller observed cancellation.
       */
      return ensureSessionWorktreeProjectPath(session, options)
    }
  }
  const pending = ensureSessionWorktreeProjectPathUnlocked(session, workspace, options).finally(
    () => {
      birthInFlight.delete(key)
    },
  )
  birthInFlight.set(key, pending)
  return await pending
}

async function recoverRecordedWorktree(input: {
  readonly session: SessionDetail
  readonly workspace: BoundWorkspaceResource
  readonly primaryPath: string
  readonly existing: string
  readonly options: SessionWorktreeBirthOptions
}) {
  if (!input.existing) return undefined
  if (existsSync(input.existing) && (await isWorktreeOf(input.primaryPath, input.existing))) {
    // Later turns pass here idle (reporting flashed a card per turn); a retried first send reports.
    const reportsRecovery =
      input.workspace.handoffSeedState === 'pending' || input.session.messages.length === 0
    if (reportsRecovery) {
      input.options.onProgress?.({
        stage: 'preparing-workspace',
        label: 'Recovering the session worktree',
        details: ['Recovering the session worktree'],
      })
    }
    await applyPendingHandoffSeed(input.primaryPath, input.existing, input.workspace)
    await setSessionWorktree(
      input.session.id,
      'worktree',
      input.existing,
      input.workspace.worktreeBranch ?? undefined,
    )
    await releaseAppliedHandoffSeed(input.primaryPath, input.workspace)
    await dispatchPendingSessionWorktreeSetup({
      session: input.session,
      options: input.options,
      primaryPath: input.primaryPath,
      sessionId: String(input.session.id),
      worktreePath: input.existing,
    })
    if (reportsRecovery) {
      input.options.onProgress?.({
        stage: 'worktree-created',
        details: ['Recovered the existing session worktree'],
        worktreePath: input.existing,
      })
    }
    return input.existing
  }
  logger.warn('Session worktree missing; refusing to run', {
    sessionId: String(input.session.id),
    missingWorktreePath: input.existing,
  })
  throw new Error(SESSION_WORKTREE_MISSING_MESSAGE)
}

function requireBirthableWorkspace(workspace: BoundWorkspaceResource) {
  if (
    workspace.lifecycleState !== 'missing' &&
    workspace.lifecycleState !== 'failed' &&
    workspace.lifecycleState !== 'releasing'
  ) {
    return
  }
  throw new Error(
    `This session's Workspace is ${workspace.lifecycleState}. Repair it or hand the Session to another Workspace.`,
  )
}

async function adoptDeterministicWorktree(input: {
  readonly session: SessionDetail
  readonly sessionId: string
  readonly primaryPath: string
  readonly worktreePath: string
  readonly workspace: BoundWorkspaceResource
  readonly options: SessionWorktreeBirthOptions
}) {
  if (!existsSync(input.worktreePath)) return undefined
  if (await isWorktreeOf(input.primaryPath, input.worktreePath)) {
    input.options.onProgress?.({
      stage: 'preparing-workspace',
      label: 'Recovering the session worktree',
      details: ['Recovering the session worktree'],
    })
    const branch = input.workspace.worktreeBranch ?? undefined
    await applyPendingHandoffSeed(input.primaryPath, input.worktreePath, input.workspace)
    const pending = await adoptSessionWorktreeForSetup(
      SessionId(input.sessionId),
      input.worktreePath,
    )
    await setSessionWorktree(SessionId(input.sessionId), 'worktree', input.worktreePath, branch)
    await dispatchPendingSessionWorktreeSetup({
      session: input.session,
      options: input.options,
      primaryPath: input.primaryPath,
      sessionId: input.sessionId,
      worktreePath: input.worktreePath,
      ...(pending ? { pending } : {}),
    })
    await releaseAppliedHandoffSeed(input.primaryPath, input.workspace)
    input.options.onProgress?.({
      stage: 'worktree-created',
      details: ['Recovered the existing session worktree'],
      worktreePath: input.worktreePath,
      ...(branch ? { branch } : {}),
    })
    return input.worktreePath
  }
  logger.warn('A non-worktree directory occupies the session worktree path', {
    sessionId: input.sessionId,
    worktreePath: input.worktreePath,
  })
  input.options.onProgress?.({
    stage: 'preparing-workspace',
    details: ['Preparing the session worktree'],
  })
  throw new Error(
    `Cannot create this session's worktree: ${input.worktreePath} already exists and is not a worktree of this repository. Remove or rename that directory, or switch this session to the current checkout.`,
  )
}

async function createSessionWorktree(input: {
  readonly session: SessionDetail
  readonly sessionId: string
  readonly primaryPath: string
  readonly worktreePath: string
  readonly workspace: BoundWorkspaceResource
  readonly options: SessionWorktreeBirthOptions
}) {
  await input.options.onBeforeWorktreeCreate?.()
  const baseRef = await resolveFreshWorktreeBaseRef(input.workspace, input.primaryPath, {
    ...(input.options.signal ? { signal: input.options.signal } : {}),
    onFetch: (base) =>
      input.options.onProgress?.({
        stage: 'fetching-base',
        label: `Pulling latest ${base} from origin`,
        details: [`Fetching origin/${base}`],
      }),
  })
  if (!baseRef) {
    throw new Error(
      'Could not create a worktree for this session: no base branch is resolvable. Select a base branch or switch this session to Local mode.',
    )
  }
  const branch =
    input.workspace.worktreeBranch ??
    (await resolveSessionWorktreeBranch(input.primaryPath, input.sessionId))
  input.options.onProgress?.({
    stage: 'checking-out-files',
    label: `Creating worktree ${branch} from ${baseRef}`,
    details: [`Creating ${branch} from ${baseRef}`],
    worktreePath: input.worktreePath,
    branch,
    baseRef,
  })
  input.options.signal?.throwIfAborted()
  const pending = await resetSessionWorktreeSetup(SessionId(input.sessionId), input.worktreePath)
  input.options.signal?.throwIfAborted()
  const payload = { path: input.worktreePath, branch, baseRef }
  // A handoff's target holds what its source holds, so its checkout downloads no LFS file.
  const result = await createGitWorktree(input.primaryPath, payload, {
    ...(input.options.signal ? { signal: input.options.signal } : {}),
    withoutLfsDownloads: input.workspace.handoffSeedState === 'pending',
  })
  input.options.signal?.throwIfAborted()
  if (!result.ok) {
    // A refusal that is a sentence already ends with its own full stop.
    const why = result.message.replace(/\.$/u, '')
    throw new Error(
      `Could not create a worktree for this session (${result.code}): ${why}. Fix the repository state or switch this session to Local mode.`,
    )
  }
  await applyPendingHandoffSeed(input.primaryPath, input.worktreePath, input.workspace)
  await setSessionWorktree(SessionId(input.sessionId), 'worktree', input.worktreePath, branch)
  await releaseAppliedHandoffSeed(input.primaryPath, input.workspace)
  input.options.onProgress?.({
    stage: 'worktree-created',
    details: [`Created ${branch} from ${baseRef}`],
    worktreePath: input.worktreePath,
    branch,
    baseRef,
  })
  await dispatchPendingSessionWorktreeSetup({
    session: input.session,
    options: input.options,
    primaryPath: input.primaryPath,
    sessionId: input.sessionId,
    worktreePath: input.worktreePath,
    branch,
    baseRef,
    pending,
  })
  return input.worktreePath
}

async function ensureSessionWorktreeProjectPathUnlocked(
  session: SessionDetail,
  workspace: BoundWorkspaceResource,
  options: SessionWorktreeBirthOptions,
) {
  const primaryPath = requireSessionProjectPath(session)
  const recordedPath = session.worktreePath?.trim()
  const existing =
    recordedPath || (workspace.lifecycleState === 'ready' ? workspace.workingPath.trim() : '')
  if (existing) await validateWorkspaceBirthAuthority(session, workspace, existing)
  // Settings may be removing it for archived Sessions; a Run must not start in a folder going away.
  if (workspace.lifecycleState === 'releasing') requireBirthableWorkspace(workspace)
  const recovered = await recoverRecordedWorktree({
    session,
    workspace,
    primaryPath,
    existing,
    options,
  })
  if (recovered) return recovered
  requireBirthableWorkspace(workspace)

  const sessionId = String(session.id)
  const worktreePath = workspace.workingPath.startsWith('pending://')
    ? resolveWorkspaceWorktreePath(primaryPath, workspace.id)
    : workspace.workingPath

  await validateWorkspaceBirthAuthority(session, workspace, worktreePath)

  const adopted = await adoptDeterministicWorktree({
    session,
    sessionId,
    primaryPath,
    worktreePath,
    workspace,
    options,
  })
  if (adopted) return adopted
  options.onProgress?.({
    stage: 'preparing-workspace',
    label: 'Preparing the session worktree',
    details: ['Preparing the session worktree'],
  })
  return createSessionWorktree({
    session,
    sessionId,
    primaryPath,
    worktreePath,
    workspace,
    options,
  })
}
