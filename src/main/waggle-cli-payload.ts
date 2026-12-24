import { PARALLEL_WAGGLE_WORKSPACE_MODES } from '@shared/constants/parallel-waggle'
import { ParallelWaggleGroupId, SessionId, SupportedModelId } from '@shared/types/brand'
import type {
  ParallelWaggleOperationCommand,
  ParallelWaggleOperationRequest,
} from '@shared/types/parallel-waggle-operations'
import { PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION } from '@shared/constants/parallel-waggle'
import { SESSION_QUERY_MAX_WAIT_MS } from '@shared/types/session-wait'
import { sessionIdFromReference } from '@shared/utils/session-link'
import { match } from '@openwaggle/ts-match'
import { CommandCliUsageError } from './command-cli-option-contract'
import { hasFlag, option, type ParsedArguments } from './mcp-cli-arguments'
import { platformPath } from './platform/platform-services'
import { parseWaggleModels, waggleThinkingLevel } from './waggle-cli-models'

function required(value: string | undefined, label: string) {
  if (!value) throw new CommandCliUsageError(`Missing ${label}.`)
  return value
}

function groupArgument(arguments_: ParsedArguments) {
  return ParallelWaggleGroupId(required(arguments_.positionals[0], '<group-id>'))
}

function sessionArgument(value: string | undefined, label: string) {
  return SessionId(sessionIdFromReference(required(value, label), label))
}

function workspaceOption(value: string | undefined) {
  if (value === undefined) return undefined
  const mode = PARALLEL_WAGGLE_WORKSPACE_MODES.find((candidate) => candidate === value)
  if (!mode) {
    throw new CommandCliUsageError(
      `--workspace must be one of ${PARALLEL_WAGGLE_WORKSPACE_MODES.join(', ')}.`,
    )
  }
  return mode
}

/** `--timeout-ms`: a whole number of milliseconds the Host can wait for. */
export function waggleTimeoutMs(arguments_: ParsedArguments) {
  const value = option(arguments_, 'timeout-ms')
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > SESSION_QUERY_MAX_WAIT_MS) {
    throw new CommandCliUsageError(
      `--timeout-ms must be a whole number of milliseconds, at most ${String(SESSION_QUERY_MAX_WAIT_MS)}.`,
    )
  }
  return parsed
}

function fusionOption(arguments_: ParsedArguments) {
  const model = option(arguments_, 'fusion-model')
  const thinking = waggleThinkingLevel(option(arguments_, 'fusion-thinking'))
  if (!hasFlag(arguments_, 'auto-fuse')) {
    if (model !== undefined || thinking !== undefined) {
      throw new CommandCliUsageError('--fusion-model and --fusion-thinking need --auto-fuse.')
    }
    return undefined
  }
  if (model === undefined) throw new CommandCliUsageError('--auto-fuse needs --fusion-model.')
  return {
    autoFuse: true,
    fusionModel: SupportedModelId(model),
    fusionThinkingLevel: thinking ?? 'medium',
  } as const
}

/** The message: the remaining words, or `--prompt-text`. */
function promptText(arguments_: ParsedArguments) {
  const words = arguments_.positionals.join(' ').trim()
  const flagged = option(arguments_, 'prompt')
  if (words !== '' && flagged !== undefined) {
    throw new CommandCliUsageError('Give the message as words or with --prompt, not both.')
  }
  const text = flagged ?? words
  return text === '' ? undefined : text
}

/** What names the Attempts' models: `--models` with its `--thinking`, or `--lineup`. */
function modelSelection(arguments_: ParsedArguments) {
  const modelsText = option(arguments_, 'models')
  const lineup = option(arguments_, 'lineup')
  if (modelsText !== undefined && lineup !== undefined) {
    throw new CommandCliUsageError('Name models with --models or --lineup, not both.')
  }
  const thinking = waggleThinkingLevel(option(arguments_, 'thinking'))
  if (modelsText === undefined && thinking !== undefined) {
    throw new CommandCliUsageError('--thinking applies to the models named with --models.')
  }
  return {
    ...(modelsText === undefined ? {} : { models: parseWaggleModels(modelsText, thinking) }),
    ...(lineup === undefined ? {} : { lineup }),
  }
}

/** Where the message and the project come from: the words and --project, or --from-session. */
function runSource(arguments_: ParsedArguments) {
  const fromSession = option(arguments_, 'from-session')
  const prompt = promptText(arguments_)
  const project = option(arguments_, 'project')
  const message = option(arguments_, 'message')
  if (fromSession !== undefined) {
    if (prompt !== undefined || project !== undefined) {
      throw new CommandCliUsageError(
        '--from-session takes the message and the project from the Session; leave out the words and --project.',
      )
    }
    return {
      fromSession: sessionArgument(fromSession, '--from-session'),
      ...(message === undefined ? {} : { messageNodeId: message }),
    }
  }
  if (message !== undefined) throw new CommandCliUsageError('--message needs --from-session.')
  if (prompt === undefined) throw new CommandCliUsageError('Missing the message to send.')
  return { prompt, projectPath: platformPath().resolve(project ?? process.cwd()) }
}

function runCommand(arguments_: ParsedArguments, idempotencyKey: string) {
  const workspace = workspaceOption(option(arguments_, 'workspace'))
  const title = option(arguments_, 'title')
  const fusion = fusionOption(arguments_)
  const command = {
    operation: 'run',
    idempotencyKey,
    ...runSource(arguments_),
    ...modelSelection(arguments_),
    ...(workspace === undefined ? {} : { workspace }),
    ...(fusion === undefined ? {} : { fusion }),
    ...(title === undefined ? {} : { title }),
  } as const satisfies ParallelWaggleOperationCommand
  return command
}

function fuseCommand(arguments_: ParsedArguments, idempotencyKey: string) {
  const sessions = option(arguments_, 'sessions')
  const model = option(arguments_, 'model')
  const thinking = waggleThinkingLevel(option(arguments_, 'thinking'))
  return {
    operation: 'fuse',
    idempotencyKey,
    groupId: groupArgument(arguments_),
    ...(sessions === undefined
      ? {}
      : {
          sessionIds: sessions
            .split(',')
            .map((value) => sessionArgument(value.trim(), '--sessions')),
        }),
    ...(model === undefined ? {} : { model: SupportedModelId(model) }),
    ...(thinking === undefined ? {} : { thinkingLevel: thinking }),
  } as const satisfies ParallelWaggleOperationCommand
}

function keepCommand(arguments_: ParsedArguments) {
  return {
    operation: 'keep',
    groupId: groupArgument(arguments_),
    sessionId: sessionArgument(arguments_.positionals[1], '<session-id>'),
    ...(hasFlag(arguments_, 'remove-other-worktrees') ? { removeOtherWorktrees: true } : {}),
  } as const satisfies ParallelWaggleOperationCommand
}

function waitCommand(arguments_: ParsedArguments) {
  const timeoutMs = waggleTimeoutMs(arguments_)
  return {
    operation: 'wait',
    groupId: groupArgument(arguments_),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  } as const satisfies ParallelWaggleOperationCommand
}

/** The operation a `waggle <command>` names, from its arguments. */
export function buildWaggleCliCommand(command: string, arguments_: ParsedArguments) {
  const idempotencyKey = option(arguments_, 'idempotency-key') ?? globalThis.crypto.randomUUID()
  const built: ParallelWaggleOperationCommand = match(command)
    .with('run', () => runCommand(arguments_, idempotencyKey))
    .with('wait', () => waitCommand(arguments_))
    .with('read', () => ({ operation: 'read', groupId: groupArgument(arguments_) }) as const)
    .with('fuse', () => fuseCommand(arguments_, idempotencyKey))
    .with('keep', () => keepCommand(arguments_))
    .with('list', () => ({ operation: 'list' }) as const)
    .with('archive', () => ({ operation: 'archive', groupId: groupArgument(arguments_) }) as const)
    .with(
      'rename',
      () =>
        ({
          operation: 'rename',
          groupId: groupArgument(arguments_),
          title: required(arguments_.positionals.slice(1).join(' ').trim(), '<title>'),
        }) as const,
    )
    .with(
      'retry',
      () =>
        ({
          operation: 'retry',
          sessionId: sessionArgument(arguments_.positionals[0], '<session-id>'),
        }) as const,
    )
    .otherwise(() => {
      throw new CommandCliUsageError(`Unsupported OpenWaggle Waggle command: ${command}.`)
    })
  return built
}

export function waggleCliRequest(command: ParallelWaggleOperationCommand) {
  return {
    contractVersion: PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
    requestId: globalThis.crypto.randomUUID(),
    command,
  } satisfies ParallelWaggleOperationRequest
}
