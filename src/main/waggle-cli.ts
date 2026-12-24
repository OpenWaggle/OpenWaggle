import { PARALLEL_WAGGLE_DEFAULT_WAIT_MS } from '@shared/constants/parallel-waggle'
import type {
  ParallelWaggleOperationCommand,
  ParallelWaggleOperationResponse,
} from '@shared/types/parallel-waggle-operations'
import { WAGGLE_CLI_AGENT_REFUSAL } from './cli-agent-refusals'
import { writeCliStdout, writeWritableChunk } from './cli-stdout'
import { validateCommandCliOptions, validateImplicitCliHelp } from './command-cli-option-contract'
import { createLocalSessionCliClientInput } from './local-session-cli-client'
import { hasFlag, parseMcpCliArguments } from './mcp-cli-arguments'
import {
  SESSION_CLI_EXIT as EXIT,
  sessionCliExitCodeForError,
  sessionCliResultErrorKind,
} from './session-cli-exit-status'
import { executeLocalSessionCommand } from './session-host/local-session-client'
import { writeSessionsCliError } from './sessions-cli-output'
import { buildWaggleCliCommand, waggleCliRequest, waggleTimeoutMs } from './waggle-cli-payload'
import { writeWaggleCliResponse } from './waggle-cli-output'

export function waggleCliUsage() {
  return `OpenWaggle Parallel Waggle

Send one message to several models at once, each in a Session of its own, then compare the
Attempts, fuse them or keep one. The Session Host runs them, so they continue after this
command ends.

Usage:
  openwaggle waggle run [message...] --models <provider/model[xN],...> [--project <path>]
  openwaggle waggle run [message...] --lineup <name|id> [--project <path>]
  openwaggle waggle run [message...]                    Uses the default lineup
  openwaggle waggle run --from-session <session> [--message <message-id>] [model options]
  openwaggle waggle wait <group-id> [--timeout-ms <ms>]
  openwaggle waggle read <group-id>
  openwaggle waggle fuse <group-id> [--sessions <id,id,...>] [--model <provider/model>] [--thinking <level>]
  openwaggle waggle keep <group-id> <session> [--remove-other-worktrees]
  openwaggle waggle list
  openwaggle waggle archive <group-id>
  openwaggle waggle rename <group-id> <title...>
  openwaggle waggle retry <session>

Run:
  --models <list>     Models with an optional xN that runs one N times (at most 4), such as
                      anthropic/claude-sonnet-5-5,openai/gpt-5.4x2. 2 to 16 Attempts in all.
  --lineup <name|id>  A saved lineup; a name that more than one lineup has is an error that lists them
  --thinking <level>  Thinking level of the --models (default: the model's default)
  --project <path>    The project the Attempts work in (default: the current folder)
  --workspace separate-worktrees|shared-folder
  --prompt <text>     The message, instead of the remaining words
  --title <title>     The group's name
  --auto-fuse --fusion-model <provider/model> [--fusion-thinking <level>]
  --from-session <session>
                      Ask other models about a message of this Session: it joins as an Attempt,
                      and each model you name forks just before the message and gets it again
                      (--models or --lineup name the new Attempts)
  --message <id>      The message to ask about (default: the Session's latest message of yours)
  --no-wait           Print the group as it started and return, with no replies; the default waits
                      until every Attempt settles (finished, failed or waiting for you) and prints
                      what \`read\` prints
  --timeout-ms <ms>   How long \`run\` waits for the Attempts (default ${String(PARALLEL_WAGGLE_DEFAULT_WAIT_MS)}; ignored with --no-wait); exit 7 when it runs out

Sessions: a <session> may be a Session link (openwaggle://sessions/<session-id>)
Common: --json, --profile <name> [--credential-stdin|--profile-credential-file <path>]
Replay: --idempotency-key <key> (run, fuse)
`
}

const CLIENT_OPTIONS = ['profile', 'credential-stdin', 'profile-credential-file'] as const
const COMMON_OPTIONS = [...CLIENT_OPTIONS, 'json'] as const
const RUN_OPTIONS = [
  'models',
  'lineup',
  'thinking',
  'project',
  'workspace',
  'prompt',
  'title',
  'auto-fuse',
  'fusion-model',
  'fusion-thinking',
  'from-session',
  'message',
  'no-wait',
  'timeout-ms',
  'idempotency-key',
] as const
const OPTIONS_BY_COMMAND: Readonly<Record<string, readonly string[]>> = {
  help: [],
  run: RUN_OPTIONS,
  wait: ['timeout-ms'],
  read: [],
  fuse: ['sessions', 'model', 'thinking', 'idempotency-key'],
  keep: ['remove-other-worktrees'],
  list: [],
  archive: [],
  rename: [],
  retry: [],
}
const BOOLEAN_OPTIONS = new Set([
  'credential-stdin',
  'json',
  'auto-fuse',
  'no-wait',
  'remove-other-worktrees',
])
const ARGUMENTS_BY_COMMAND = {
  help: { minimum: 0, maximum: 0 },
  run: { minimum: 0 },
  wait: { minimum: 1, maximum: 1 },
  read: { minimum: 1, maximum: 1 },
  fuse: { minimum: 1, maximum: 1 },
  keep: { minimum: 2, maximum: 2 },
  list: { minimum: 0, maximum: 0 },
  archive: { minimum: 1, maximum: 1 },
  rename: { minimum: 2 },
  retry: { minimum: 1, maximum: 1 },
} as const

type WaggleCliClient = Awaited<ReturnType<typeof createLocalSessionCliClientInput>>

async function executeWaggleCommand(
  client: WaggleCliClient,
  command: ParallelWaggleOperationCommand,
) {
  const result = await executeLocalSessionCommand({
    ...client,
    payload: { contract: 'parallel-waggle-v1', request: waggleCliRequest(command) },
  })
  if (result.contract !== 'parallel-waggle-v1') {
    throw new Error('The Session Host answered with another contract.')
  }
  return result.response
}

function responseErrorKind(response: ParallelWaggleOperationResponse) {
  const error = sessionCliResultErrorKind({ contract: 'parallel-waggle-v1', response })
  if (error) return error
  // A wait that ran out before the group settled still answers on stdout, with the timeout exit.
  return response.outcome.effect === 'group' && response.outcome.timedOut
    ? ('timeout' as const)
    : undefined
}

/** `run` without `--no-wait`: start the group, then wait for it in as many requests as it takes. */
async function runAndWait(
  client: WaggleCliClient,
  command: ParallelWaggleOperationCommand,
  timeoutMs: number,
  json: boolean,
) {
  const started = await executeWaggleCommand(client, command)
  if (started.outcome.effect !== 'started') return started
  if (!json) {
    await writeWritableChunk(
      process.stderr,
      `Started group ${started.outcome.groupId}; waiting for the Attempts. Ctrl-C leaves them running.\n`,
    )
  }
  return await executeWaggleCommand(client, {
    operation: 'wait',
    groupId: started.outcome.groupId,
    timeoutMs,
  })
}

export async function runWaggleCli(args: readonly string[]) {
  const parsed = parseMcpCliArguments(args)
  const command = parsed.positionals[0]
  const arguments_ = { ...parsed, positionals: parsed.positionals.slice(1) }
  const json = hasFlag(arguments_, 'json')
  try {
    if (!command) {
      validateImplicitCliHelp('OpenWaggle Waggle', parsed)
      await writeCliStdout(waggleCliUsage())
      return EXIT.SUCCESS
    }
    validateCommandCliOptions({
      surface: 'OpenWaggle Waggle',
      route: command,
      arguments: arguments_,
      optionsByRoute: OPTIONS_BY_COMMAND,
      commonOptions: COMMON_OPTIONS,
      booleanOptions: BOOLEAN_OPTIONS,
      argumentsByRoute: ARGUMENTS_BY_COMMAND,
    })
    if (command === 'help') {
      await writeCliStdout(waggleCliUsage())
      return EXIT.SUCCESS
    }
    const operation = buildWaggleCliCommand(command, arguments_)
    const client = await createLocalSessionCliClientInput(arguments_, {
      agentRefusal: WAGGLE_CLI_AGENT_REFUSAL,
    })
    const waits = operation.operation === 'run' && !hasFlag(arguments_, 'no-wait')
    const timeoutMs = waggleTimeoutMs(arguments_) ?? PARALLEL_WAGGLE_DEFAULT_WAIT_MS
    const response = waits
      ? await runAndWait(client, operation, timeoutMs, json)
      : await executeWaggleCommand(client, operation)
    await writeWaggleCliResponse(`waggle ${command}`, response, json)
    const error = responseErrorKind(response)
    return error ? sessionCliExitCodeForError(error) : EXIT.SUCCESS
  } catch (error) {
    const kind = writeSessionsCliError(error, json)
    return sessionCliExitCodeForError(kind)
  }
}
