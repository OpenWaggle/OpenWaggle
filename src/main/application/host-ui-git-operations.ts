import { match } from '@openwaggle/ts-match'
import { Schema } from '@shared/schema'
import {
  changeRequestPreflightPayloadSchema,
  gitBranchCheckoutPayloadSchema,
  gitBranchCreatePayloadSchema,
  gitCommitPayloadSchema,
  gitRunStackedActionOptionsSchema,
  gitWorkingTreeMutatePayloadSchema,
} from '@shared/schemas/git-requests'
import { sourceControlConfigureRequestSchema } from '@shared/schemas/source-control'
import type { HOST_UI_GIT_CHANNELS } from '@shared/types/host-ui-machine-channels/git'
import * as Effect from 'effect/Effect'
import {
  checkoutChangeRequest,
  listChangeRequests,
  preflightChangeRequest,
} from '../services/git/change-request-operations'
import { adoptionSchema, referenceSchema } from '../services/git/change-request-schemas'
import {
  checkoutBranch,
  checkWorktree,
  createBranch,
  listGitBranchesCached,
  mutateWorkingTree,
  readGitAllChangesDiff,
  readGitBranchDiff,
  readGitDiff,
  readGitStatus,
  readLocalVcs,
  readRemoteVcs,
  stageAll,
  validateBranchName,
} from '../services/git/git-host-operations'
import { branchDiffBaseRefSchema, projectPathSchema } from '../services/git/shared'
import { cancelStackedGitOperation } from '../services/git/stacked-action-run'
import { readRevertAllCandidate, revertAllConfirmed } from '../services/git/working-tree-revert'
import { listWorktreesWithWorkspaceMetadata } from './host-ui-worktree-list'
import {
  configureSourceControlOperation,
  readChangeRequestOpenDestination,
  readSourceControlHosts,
  refreshSourceControlStatus,
  removeSourceControlHostToken,
  saveSourceControlHostToken,
  sourceControlPathSchema,
  sourceControlProjectPathSchema,
} from '../services/source-control/source-control-operations'
import {
  commitGitOperation,
  planStackedGitActionOperation,
  runConfirmedStackedGitActionOperation,
} from './host-ui-git-session-operations'
import { requireHostUiArgCount, TWO_ARGUMENTS } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

/**
 * The Git and source-control operations of the Session Host (ADR 0079). `host-ui-git-dispatcher`
 * loads this module on the first Git request, so a process that runs no Git does not load Git.
 */
export type HostUiGitChannel = (typeof HOST_UI_GIT_CHANNELS)[number]

const THREE_ARGUMENTS = 3
const THIRD_ARGUMENT_INDEX = 2
const nullableStringSchema = Schema.NullOr(Schema.String)

/** Checks the argument count, decodes the first argument as a project path, then runs `run`. */
function withProjectPath<A, E, R>(
  args: readonly unknown[],
  count: number,
  run: (projectPath: string) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, count)
    const projectPath = yield* decodeSessionOperationArgument(projectPathSchema, args[0])
    return yield* run(projectPath)
  })
}

function decodeSecond<A, I>(args: readonly unknown[], schema: Schema.Codec<A, I>) {
  return decodeSessionOperationArgument(schema, args[1])
}

function decodeThird<A, I>(args: readonly unknown[], schema: Schema.Codec<A, I>) {
  return decodeSessionOperationArgument(schema, args[THIRD_ARGUMENT_INDEX])
}

/** A stacked action confirmed by the person, keyed by the Host operation id the window chose. */
function runConfirmedStackedAction(args: readonly unknown[]) {
  return withProjectPath(args, THREE_ARGUMENTS, (projectPath) =>
    Effect.gen(function* () {
      const options = yield* decodeSecond(args, gitRunStackedActionOptionsSchema)
      const confirmedTargetIdentity = yield* decodeThird(args, nullableStringSchema)
      return yield* runConfirmedStackedGitActionOperation({
        projectPath,
        options,
        operationId: options.operationId ?? globalThis.crypto.randomUUID(),
        confirmedTargetIdentity,
      })
    }),
  )
}

function dispatchGitReadOperation(
  channel: Extract<
    HostUiGitChannel,
    | 'git:status'
    | 'git:diff'
    | 'git:branch-diff'
    | 'git:all-diff'
    | 'git:branches:list'
    | 'git:branches:validate-name'
    | 'git:worktrees:list'
    | 'git:worktrees:check'
    | 'git:vcs-status:local'
    | 'git:vcs-status:remote'
  >,
  args: readonly unknown[],
) {
  return match(channel)
    .with('git:status', () => withProjectPath(args, 1, readGitStatus))
    .with('git:diff', () => withProjectPath(args, 1, readGitDiff))
    .with('git:branch-diff', () =>
      withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
        decodeSecond(args, branchDiffBaseRefSchema).pipe(
          Effect.flatMap((baseRef) => readGitBranchDiff(projectPath, baseRef)),
        ),
      ),
    )
    .with('git:all-diff', () =>
      withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
        decodeSecond(args, branchDiffBaseRefSchema).pipe(
          Effect.flatMap((baseRef) => readGitAllChangesDiff(projectPath, baseRef)),
        ),
      ),
    )
    .with('git:branches:list', () => withProjectPath(args, 1, listGitBranchesCached))
    .with('git:branches:validate-name', () =>
      withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
        decodeSecond(args, Schema.String).pipe(
          Effect.flatMap((name) => validateBranchName(projectPath, name)),
        ),
      ),
    )
    .with('git:worktrees:list', () => withProjectPath(args, 1, listWorktreesWithWorkspaceMetadata))
    .with('git:worktrees:check', () =>
      requireHostUiArgCount(args, 1).pipe(Effect.andThen(checkWorktree(args[0]))),
    )
    .with('git:vcs-status:local', () => withProjectPath(args, 1, readLocalVcs))
    .with('git:vcs-status:remote', () => withProjectPath(args, 1, readRemoteVcs))
    .exhaustive()
}

function dispatchGitMutationOperation(
  channel: Exclude<HostUiGitChannel, Parameters<typeof dispatchGitReadOperation>[0]>,
  args: readonly unknown[],
) {
  return (
    match(channel)
      .with('git:commit', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, gitCommitPayloadSchema).pipe(
            Effect.flatMap((payload) => commitGitOperation(projectPath, payload)),
          ),
        ),
      )
      .with('git:branches:checkout', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, gitBranchCheckoutPayloadSchema).pipe(
            Effect.flatMap((payload) => checkoutBranch(projectPath, payload)),
          ),
        ),
      )
      .with('git:branches:create', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, gitBranchCreatePayloadSchema).pipe(
            Effect.flatMap((payload) => createBranch(projectPath, payload)),
          ),
        ),
      )
      .with('git:working-tree:stage-all', () => withProjectPath(args, 1, stageAll))
      .with('git:working-tree:mutate', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, gitWorkingTreeMutatePayloadSchema).pipe(
            Effect.flatMap((payload) => mutateWorkingTree(projectPath, payload)),
          ),
        ),
      )
      .with('git:working-tree:revert-all-candidate', () =>
        withProjectPath(args, 1, (projectPath) =>
          Effect.promise(() => readRevertAllCandidate(projectPath)),
        ),
      )
      .with('git:working-tree:revert-all-confirmed', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, nullableStringSchema).pipe(
            Effect.flatMap((fingerprint) => revertAllConfirmed(projectPath, fingerprint)),
          ),
        ),
      )
      .with('git:stacked-action:plan', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, gitRunStackedActionOptionsSchema).pipe(
            Effect.flatMap((options) => planStackedGitActionOperation(projectPath, options)),
          ),
        ),
      )
      .with('git:stacked-action:run-confirmed', () => runConfirmedStackedAction(args))
      .with('git:stacked-action:cancel', () =>
        requireHostUiArgCount(args, 1).pipe(
          Effect.andThen(decodeSessionOperationArgument(Schema.String, args[0])),
          Effect.map(cancelStackedGitOperation),
        ),
      )
      .with('git:change-request:preflight', () =>
        withProjectPath(args, TWO_ARGUMENTS, (projectPath) =>
          decodeSecond(args, changeRequestPreflightPayloadSchema).pipe(
            Effect.flatMap((payload) => preflightChangeRequest(projectPath, payload)),
          ),
        ),
      )
      .with('git:change-request:list', () => withProjectPath(args, 1, listChangeRequests))
      .with('git:change-request:checkout', () =>
        withProjectPath(args, THREE_ARGUMENTS, (repositoryPath) =>
          Effect.gen(function* () {
            const reference = yield* decodeSecond(args, referenceSchema)
            const adoption = yield* decodeThird(args, adoptionSchema)
            return yield* checkoutChangeRequest(repositoryPath, reference, adoption)
          }),
        ),
      )
      .with('source-control:hosts', () =>
        requireHostUiArgCount(args, 0).pipe(Effect.andThen(readSourceControlHosts())),
      )
      .with('source-control:open-destination', () =>
        requireHostUiArgCount(args, 1).pipe(
          Effect.andThen(decodeSessionOperationArgument(sourceControlProjectPathSchema, args[0])),
          Effect.flatMap(readChangeRequestOpenDestination),
        ),
      )
      .with('source-control:refresh-status', () =>
        requireHostUiArgCount(args, 1).pipe(
          Effect.andThen(decodeSessionOperationArgument(sourceControlPathSchema, args[0])),
          Effect.flatMap(refreshSourceControlStatus),
        ),
      )
      .with('source-control:configure', () =>
        requireHostUiArgCount(args, 1).pipe(
          Effect.andThen(
            decodeSessionOperationArgument(sourceControlConfigureRequestSchema, args[0]),
          ),
          Effect.flatMap(configureSourceControlOperation),
        ),
      )
      // The token is checked by the operation, whose refusals never repeat it.
      .with('source-control:save-host-token', () =>
        Effect.gen(function* () {
          yield* requireHostUiArgCount(args, 1)
          return yield* saveSourceControlHostToken(args[0])
        }),
      )
      .with('source-control:remove-host-token', () =>
        Effect.gen(function* () {
          yield* requireHostUiArgCount(args, 1)
          return yield* removeSourceControlHostToken(args[0])
        }),
      )
      .exhaustive()
  )
}

const GIT_READ_CHANNELS: ReadonlySet<HostUiGitChannel> = new Set([
  'git:status',
  'git:diff',
  'git:branch-diff',
  'git:all-diff',
  'git:branches:list',
  'git:branches:validate-name',
  'git:worktrees:list',
  'git:worktrees:check',
  'git:vcs-status:local',
  'git:vcs-status:remote',
] as const)

function isGitReadChannel(
  channel: HostUiGitChannel,
): channel is Parameters<typeof dispatchGitReadOperation>[0] {
  return GIT_READ_CHANNELS.has(channel)
}

type HostUiGitOperation =
  | ReturnType<typeof dispatchGitReadOperation>
  | ReturnType<typeof dispatchGitMutationOperation>
export type HostUiGitError = Effect.Error<HostUiGitOperation>
export type HostUiGitServices = Effect.Services<HostUiGitOperation>

export function runHostUiGitOperation(channel: HostUiGitChannel, args: readonly unknown[]) {
  // One Effect type for every channel, so a caller provides the Host's services once.
  const operation: Effect.Effect<unknown, HostUiGitError, HostUiGitServices> = isGitReadChannel(
    channel,
  )
    ? dispatchGitReadOperation(channel, args)
    : dispatchGitMutationOperation(channel, args)
  return operation
}
