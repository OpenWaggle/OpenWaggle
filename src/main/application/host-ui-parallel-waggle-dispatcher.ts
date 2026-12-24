/**
 * Parallel Waggle in the Session Host (ADR 0100, revisions 39 and 40): Lineups and the page-wide defaults
 * in Pi files next to the Waggle presets, and the Host-owned group of peer root Sessions. The
 * window relays each channel (`parallel-waggle-handler.ts`); this decodes its arguments and calls
 * the repository or the group service.
 */
import { match } from '@openwaggle/ts-match'
import { Schema } from '@shared/schema'
import {
  lineupIdSchema,
  lineupInputSchema,
  parallelWaggleDefaultsSchema,
  parallelWaggleGroupIdSchema,
} from '@shared/schemas/parallel-waggle'
import {
  addParallelWaggleAttemptCommandSchema,
  archiveParallelWaggleGroupCommandSchema,
  askOtherModelsCommandSchema,
  createParallelWaggleGroupCommandSchema,
  detachParallelWaggleMemberCommandSchema,
  keepParallelWaggleMemberCommandSchema,
  renameParallelWaggleGroupCommandSchema,
  retryParallelWaggleAttemptCommandSchema,
  startParallelWaggleFusionCommandSchema,
} from '@shared/schemas/parallel-waggle-commands'
import type { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type { HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-40'
import * as Effect from 'effect/Effect'
import {
  ParallelWaggleService,
  type ParallelWaggleServiceShape,
} from '../ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import { validateProjectPath } from '../utils/project-path-validation'
import { optionalProjectPathArgumentSchema } from './host-ui-argument-schemas'
import { areaChannelGuard } from './host-ui-area-dispatch'
import { requireHostUiArgCount, TWO_ARGUMENTS } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

type ParallelWaggleChannel =
  | (typeof HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS)[number]

export function isHostUiParallelWaggleChannel(
  channel: HostBackedGuiChannel,
): channel is ParallelWaggleChannel {
  return channel.startsWith('parallel-waggle:')
}

const nullableLineupIdSchema = Schema.NullOr(lineupIdSchema)

/** A Lineup's project, when it has one: an existing absolute folder, which Pi's file goes in. */
function lineupProjectPath(rawProjectPath: unknown) {
  return decodeSessionOperationArgument(optionalProjectPathArgumentSchema, rawProjectPath).pipe(
    Effect.flatMap(validateProjectPath),
  )
}

/** Lineups and the page-wide defaults: Pi files on the Host's disk. */
const SETTINGS_CHANNELS = [
  'parallel-waggle:list-lineups',
  'parallel-waggle:save-lineup',
  'parallel-waggle:delete-lineup',
  'parallel-waggle:get-defaults',
  'parallel-waggle:set-defaults',
  'parallel-waggle:get-default-lineups',
  'parallel-waggle:set-default-lineup',
] as const satisfies readonly ParallelWaggleChannel[]
const isSettingsChannel = areaChannelGuard(SETTINGS_CHANNELS)

/** One group command: its single argument decoded, then run on the group service, to the end. */
function groupCommand<A, I, B>(
  args: readonly unknown[],
  schema: Schema.Codec<A, I>,
  run: (service: ParallelWaggleServiceShape, command: A) => Effect.Effect<B>,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 1)
    const command = yield* decodeSessionOperationArgument(schema, args[0])
    const service = yield* ParallelWaggleService
    return yield* Effect.uninterruptible(run(service, command))
  })
}

function dispatchSettings(channel: (typeof SETTINGS_CHANNELS)[number], args: readonly unknown[]) {
  return match(channel)
    .with('parallel-waggle:list-lineups', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0, 1)
        const projectPath = yield* lineupProjectPath(args[0])
        const repository = yield* ParallelWaggleSettingsRepository
        return [...(yield* repository.listLineups(projectPath))]
      }),
    )
    .with('parallel-waggle:save-lineup', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 1, TWO_ARGUMENTS)
        const lineup = yield* decodeSessionOperationArgument(lineupInputSchema, args[0])
        const projectPath = yield* lineupProjectPath(args[1])
        const repository = yield* ParallelWaggleSettingsRepository
        return yield* Effect.uninterruptible(repository.saveLineup(lineup, projectPath))
      }),
    )
    .with('parallel-waggle:delete-lineup', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 1, TWO_ARGUMENTS)
        const id = yield* decodeSessionOperationArgument(lineupIdSchema, args[0])
        const projectPath = yield* lineupProjectPath(args[1])
        const repository = yield* ParallelWaggleSettingsRepository
        yield* Effect.uninterruptible(repository.deleteLineup(id, projectPath))
      }),
    )
    .with('parallel-waggle:get-defaults', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0)
        const repository = yield* ParallelWaggleSettingsRepository
        return yield* repository.getDefaults()
      }),
    )
    .with('parallel-waggle:set-defaults', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 1)
        const defaults = yield* decodeSessionOperationArgument(
          parallelWaggleDefaultsSchema,
          args[0],
        )
        const repository = yield* ParallelWaggleSettingsRepository
        return yield* Effect.uninterruptible(repository.setDefaults(defaults))
      }),
    )
    .with('parallel-waggle:get-default-lineups', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0, 1)
        const projectPath = yield* lineupProjectPath(args[0])
        const repository = yield* ParallelWaggleSettingsRepository
        return yield* repository.getDefaultLineups(projectPath)
      }),
    )
    .with('parallel-waggle:set-default-lineup', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 1, TWO_ARGUMENTS)
        const id = yield* decodeSessionOperationArgument(nullableLineupIdSchema, args[0])
        const projectPath = yield* lineupProjectPath(args[1])
        const repository = yield* ParallelWaggleSettingsRepository
        yield* Effect.uninterruptible(repository.setDefaultLineup(id, projectPath))
      }),
    )
    .exhaustive()
}

function dispatchGroups(
  channel: Exclude<ParallelWaggleChannel, (typeof SETTINGS_CHANNELS)[number]>,
  args: readonly unknown[],
) {
  return match(channel)
    .with('parallel-waggle:list-groups', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0)
        const service = yield* ParallelWaggleService
        return [...(yield* service.listGroups())]
      }),
    )
    .with('parallel-waggle:list-held-sessions', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0)
        const service = yield* ParallelWaggleService
        return [...(yield* service.listHeldSessions())]
      }),
    )
    .with('parallel-waggle:get-group', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 1)
        const groupId = yield* decodeSessionOperationArgument(parallelWaggleGroupIdSchema, args[0])
        const service = yield* ParallelWaggleService
        return yield* service.getGroup(groupId)
      }),
    )
    .with('parallel-waggle:create-group', () =>
      groupCommand(args, createParallelWaggleGroupCommandSchema, (service, command) =>
        service.createGroup(command),
      ),
    )
    .with('parallel-waggle:ask-other-models', () =>
      groupCommand(args, askOtherModelsCommandSchema, (service, command) =>
        service.askOtherModels(command),
      ),
    )
    .with('parallel-waggle:add-attempt', () =>
      groupCommand(args, addParallelWaggleAttemptCommandSchema, (service, command) =>
        service.addAttempt(command),
      ),
    )
    .with('parallel-waggle:start-fusion', () =>
      groupCommand(args, startParallelWaggleFusionCommandSchema, (service, command) =>
        service.startFusion(command),
      ),
    )
    .with('parallel-waggle:keep', () =>
      groupCommand(args, keepParallelWaggleMemberCommandSchema, (service, command) =>
        service.keep(command),
      ),
    )
    .with('parallel-waggle:archive-group', () =>
      groupCommand(args, archiveParallelWaggleGroupCommandSchema, (service, command) =>
        service.archiveGroup(command),
      ),
    )
    .with('parallel-waggle:detach-member', () =>
      groupCommand(args, detachParallelWaggleMemberCommandSchema, (service, command) =>
        service.detachMember(command),
      ),
    )
    .with('parallel-waggle:retry-attempt', () =>
      groupCommand(args, retryParallelWaggleAttemptCommandSchema, (service, command) =>
        service.retryAttempt(command),
      ),
    )
    .with('parallel-waggle:rename-group', () =>
      groupCommand(args, renameParallelWaggleGroupCommandSchema, (service, command) =>
        service.renameGroup(command),
      ),
    )
    .exhaustive()
}

export function dispatchHostUiParallelWaggleOperation(
  channel: ParallelWaggleChannel,
  args: readonly unknown[],
) {
  return isSettingsChannel(channel)
    ? dispatchSettings(channel, args)
    : dispatchGroups(channel, args)
}
