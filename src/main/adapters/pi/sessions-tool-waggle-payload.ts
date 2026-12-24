import { PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION } from '@shared/constants/parallel-waggle'
import { matchBy } from '@openwaggle/ts-match'
import { ParallelWaggleGroupId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type {
  ParallelWaggleOperationCommand,
  ParallelWaggleRunModel,
} from '@shared/types/parallel-waggle-operations'
import { THINKING_LEVELS, type ThinkingLevel } from '@shared/types/settings'
import { sessionIdFromReference } from '@shared/utils/session-link'
import type { SessionsToolParameters } from './sessions-tool-parameters'
import type { SessionsToolSource } from './sessions-tool-payload'

export type SessionsToolWaggleInput = Extract<
  SessionsToolParameters,
  { action: `waggle_${string}` }
>

export function isSessionsToolWaggleAction(
  input: SessionsToolParameters,
): input is SessionsToolWaggleInput {
  return input.action.startsWith('waggle_')
}

function thinkingLevel(value: string | undefined) {
  if (value === undefined) return undefined
  const level: ThinkingLevel | undefined = THINKING_LEVELS.find((candidate) => candidate === value)
  if (!level) throw new Error(`thinking must be one of ${THINKING_LEVELS.join(', ')}.`)
  return level
}

function runModels(
  models: readonly {
    model: string
    thinking?: string
    attempts?: number
  }[],
) {
  return models.map((entry) => {
    const level = thinkingLevel(entry.thinking)
    return {
      model: SupportedModelId(entry.model),
      ...(level === undefined ? {} : { thinkingLevel: level }),
      ...(entry.attempts === undefined ? {} : { attempts: entry.attempts }),
    } satisfies ParallelWaggleRunModel
  })
}

function fusionSettings(input: {
  autoFuse: boolean
  fusionModel: string | null
  fusionThinkingLevel: string
}) {
  return {
    autoFuse: input.autoFuse,
    fusionModel: input.fusionModel === null ? null : SupportedModelId(input.fusionModel),
    fusionThinkingLevel: thinkingLevel(input.fusionThinkingLevel) ?? 'medium',
  } as const
}

/** A retried tool call starts its group, or its Fusion, once. */
function idempotencyKey(input: { readonly idempotencyKey?: string }, source: SessionsToolSource) {
  if (input.idempotencyKey) return input.idempotencyKey
  return source.toolCallId ? `sessions-tool:${source.runId}:${source.toolCallId}` : undefined
}

function sessionReference(value: string, label: string) {
  return SessionId(sessionIdFromReference(value, label))
}

type RunInput = Extract<SessionsToolWaggleInput, { action: 'waggle_run' }>
type FuseInput = Extract<SessionsToolWaggleInput, { action: 'waggle_fuse' }>

function runCommand(input: RunInput, source: SessionsToolSource) {
  const key = idempotencyKey(input, source)
  // A group of a project Session starts in that project unless the call names another; a Chat
  // names none, so a Chat's agent starts one from a Session or names a project.
  const projectPath =
    input.fromSession === undefined
      ? (input.projectPath ?? (source.chat ? undefined : source.projectPath))
      : undefined
  return {
    operation: 'run',
    ...(key === undefined ? {} : { idempotencyKey: key }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    ...(projectPath === undefined ? {} : { projectPath }),
    ...(input.models === undefined ? {} : { models: runModels(input.models) }),
    ...(input.lineup === undefined ? {} : { lineup: input.lineup }),
    ...(input.fromSession === undefined
      ? {}
      : { fromSession: sessionReference(input.fromSession, 'fromSession') }),
    ...(input.messageNodeId === undefined ? {} : { messageNodeId: input.messageNodeId }),
    ...(input.workspaceMode === undefined ? {} : { workspace: input.workspaceMode }),
    ...(input.fusion === undefined ? {} : { fusion: fusionSettings(input.fusion) }),
    ...(input.title === undefined ? {} : { title: input.title }),
  } satisfies ParallelWaggleOperationCommand
}

function fuseCommand(input: FuseInput, source: SessionsToolSource) {
  const key = idempotencyKey(input, source)
  const level = thinkingLevel(input.thinking)
  return {
    operation: 'fuse',
    ...(key === undefined ? {} : { idempotencyKey: key }),
    groupId: ParallelWaggleGroupId(input.groupId),
    ...(input.memberSessionIds === undefined
      ? {}
      : {
          sessionIds: input.memberSessionIds.map((id) => sessionReference(id, 'memberSessionIds')),
        }),
    ...(input.model === undefined ? {} : { model: SupportedModelId(input.model) }),
    ...(level === undefined ? {} : { thinkingLevel: level }),
  } satisfies ParallelWaggleOperationCommand
}

function command(input: SessionsToolWaggleInput, source: SessionsToolSource) {
  const built: ParallelWaggleOperationCommand = matchBy(input, 'action')
    .with('waggle_run', (run) => runCommand(run, source))
    .with('waggle_fuse', (fuse) => fuseCommand(fuse, source))
    .with('waggle_wait', (wait) => ({
      operation: 'wait',
      groupId: ParallelWaggleGroupId(wait.groupId),
      ...(wait.timeoutMs === undefined ? {} : { timeoutMs: wait.timeoutMs }),
    }))
    .with('waggle_read', (read) => ({
      operation: 'read',
      groupId: ParallelWaggleGroupId(read.groupId),
    }))
    .with('waggle_keep', (keep) => ({
      operation: 'keep',
      groupId: ParallelWaggleGroupId(keep.groupId),
      sessionId: sessionReference(keep.sessionId, 'sessionId'),
      ...(keep.removeOtherWorktrees === undefined
        ? {}
        : { removeOtherWorktrees: keep.removeOtherWorktrees }),
    }))
    .with('waggle_list', () => ({ operation: 'list' }))
    .with('waggle_archive', (archive) => ({
      operation: 'archive',
      groupId: ParallelWaggleGroupId(archive.groupId),
    }))
    .with('waggle_rename', (rename) => ({
      operation: 'rename',
      groupId: ParallelWaggleGroupId(rename.groupId),
      title: rename.title,
    }))
    .with('waggle_retry', (retry) => ({
      operation: 'retry',
      sessionId: sessionReference(retry.sessionId, 'sessionId'),
    }))
    .exhaustive()
  return built
}

/** The `parallel-waggle-v1` request a Parallel Waggle action of the hive tool sends. */
export function buildSessionsToolWagglePayload(
  input: SessionsToolWaggleInput,
  source: SessionsToolSource,
) {
  return {
    contract: 'parallel-waggle-v1',
    request: {
      contractVersion: PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      command: command(input, source),
    },
  } satisfies LocalSessionCommandPayload
}
