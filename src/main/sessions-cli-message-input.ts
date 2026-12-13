import { constants as FS_CONSTANTS } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { decodeLocalSessionCommandPayload } from '@shared/schemas/local-session-protocol'
import { isSessionInputTextWithinLimit, SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { sessionIdFromReference } from '@shared/utils/session-link'
import { resolveCliProjectPath } from './cli-project-path'
import { hasFlag, option, type ParsedArguments } from './mcp-cli-arguments'

const MESSAGE_INPUT_COMMANDS = new Set([
  'launch',
  'spawn',
  'message',
  'start',
  'follow-up',
  'steer',
  'replace',
  'report',
])

interface CliInputFileStats {
  readonly ctimeMs: number
  readonly dev: number
  readonly ino: number
  readonly mtimeMs: number
  readonly size: number
  isFile(): boolean
}

interface CliInputFileHandle {
  close(): Promise<void>
  read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesRead: number }>
  stat(): Promise<CliInputFileStats>
}

export interface CliInputFileSystem {
  lstat(filePath: string): Promise<CliInputFileStats>
  open(filePath: string, flags: number): Promise<CliInputFileHandle>
}

const NODE_INPUT_FILE_SYSTEM: CliInputFileSystem = { lstat, open }

function sameInputFile(left: CliInputFileStats, right: CliInputFileStats) {
  return left.dev === right.dev && left.ino === right.ino
}

function sameInputVersion(left: CliInputFileStats, right: CliInputFileStats) {
  return (
    sameInputFile(left, right) &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  )
}

export interface ResolvedSessionsCliInput {
  readonly arguments: ParsedArguments
  readonly payload?: LocalSessionCommandPayload
}

export function readCliStdin() {
  process.stdin.setEncoding('utf8')
  return new Promise<string>((resolve, reject) => {
    let text = ''
    process.stdin.on('data', (chunk: string) => {
      text += chunk
      if (!isSessionInputTextWithinLimit(text)) {
        reject(new Error('CLI input exceeds 16 MiB.'))
        process.stdin.destroy()
      }
    })
    process.stdin.once('end', () => resolve(text))
    process.stdin.once('error', reject)
  })
}

export async function readUtf8File(
  filePath: string,
  fileSystem: CliInputFileSystem = NODE_INPUT_FILE_SYSTEM,
) {
  const pathStats = await fileSystem.lstat(filePath)
  if (!pathStats.isFile()) throw new Error('CLI input must be a regular file.')
  const limit = SESSION_INPUT_LIMITS.persistedTextBytes
  if (pathStats.size > limit) throw new Error('CLI input exceeds 16 MiB.')
  const handle = await fileSystem.open(
    filePath,
    FS_CONSTANTS.O_RDONLY | FS_CONSTANTS.O_NONBLOCK | (FS_CONSTANTS.O_NOFOLLOW ?? 0),
  )
  try {
    const openedStats = await handle.stat()
    if (!openedStats.isFile()) throw new Error('CLI input must be a regular file.')
    if (openedStats.size > limit) throw new Error('CLI input exceeds 16 MiB.')
    if (!sameInputVersion(pathStats, openedStats)) {
      throw new Error('CLI input changed while it was being opened.')
    }
    const bytes = Buffer.allocUnsafe(limit + 1)
    let bytesRead = 0
    while (bytesRead < bytes.byteLength) {
      const result = await handle.read(bytes, bytesRead, bytes.byteLength - bytesRead, bytesRead)
      if (result.bytesRead === 0) break
      bytesRead += result.bytesRead
    }
    const finalStats = await handle.stat()
    if (bytesRead > limit || finalStats.size > limit) {
      throw new Error('CLI input exceeds 16 MiB.')
    }
    const finalPathStats = await fileSystem.lstat(filePath)
    if (
      bytesRead !== openedStats.size ||
      !sameInputVersion(openedStats, finalStats) ||
      !sameInputVersion(openedStats, finalPathStats)
    ) {
      throw new Error('CLI input changed while it was being read.')
    }
    return bytes.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

function withResolvedText(arguments_: ParsedArguments, text: string) {
  if (text.trim().length === 0) throw new Error('Message input must not be empty.')
  if (!isSessionInputTextWithinLimit(text)) throw new Error('CLI input exceeds 16 MiB.')
  const options = new Map(arguments_.options)
  options.set('text', [text])
  return { ...arguments_, options }
}

function requestTargetBinding(payload: LocalSessionCommandPayload, workingDirectory: string) {
  if (payload.contract === 'session-lifecycle-v2') {
    const command = payload.request.command
    // The CLI's launch always names a project; only a Launch schedule launches a Chat.
    if (command.operation === 'launch' && !('chat' in command)) {
      const projectPath = resolveCliProjectPath(command.projectPath, workingDirectory)
      return {
        operation: command.operation,
        target: projectPath,
        payload: {
          ...payload,
          request: { ...payload.request, command: { ...command, projectPath } },
        } satisfies LocalSessionCommandPayload,
      }
    }
    if (command.operation === 'spawn') {
      return { operation: command.operation, target: command.parentSessionId, payload }
    }
    return undefined
  }
  if (payload.contract !== 'session-control-v2') return undefined
  const command = payload.request.command
  if (
    command.operation !== 'message' &&
    command.operation !== 'start' &&
    command.operation !== 'follow-up' &&
    command.operation !== 'steer' &&
    command.operation !== 'replace' &&
    command.operation !== 'report'
  ) {
    return undefined
  }
  return { operation: command.operation, target: command.sessionId, payload }
}

function expectedRequestContract(command: string) {
  return command === 'launch' || command === 'spawn' ? 'session-lifecycle-v2' : 'session-control-v2'
}

function assertRequestMatchesCommand(input: {
  readonly command: string
  readonly arguments: ParsedArguments
  readonly payload: LocalSessionCommandPayload
  readonly workingDirectory: string
}) {
  const { command, payload } = input
  const binding = requestTargetBinding(payload, input.workingDirectory)
  if (!binding) {
    throw new Error(
      `--request-file contract must be ${expectedRequestContract(command)} for ${command}.`,
    )
  }
  if (binding.operation !== command) {
    throw new Error(`--request-file operation must be ${command}.`)
  }
  const positionalTarget = input.arguments.positionals[0] ?? ''
  const resolvedPositionalTarget =
    command === 'launch'
      ? resolveCliProjectPath(positionalTarget, input.workingDirectory)
      : sessionIdFromReference(positionalTarget, 'Session ID')
  if (binding.target !== resolvedPositionalTarget) {
    throw new Error(`--request-file target must be the same as the positional ${command} target.`)
  }
  return binding.payload
}

function inputSources(arguments_: ParsedArguments) {
  return [
    option(arguments_, 'text') === undefined ? null : 'text',
    hasFlag(arguments_, 'stdin') ? 'stdin' : null,
    option(arguments_, 'input-file') === undefined ? null : 'input-file',
    option(arguments_, 'request-file') === undefined ? null : 'request-file',
  ].filter((source): source is string => source !== null)
}

async function resolveRequestPayload(input: {
  readonly command: string
  readonly arguments: ParsedArguments
  readonly consumeStdin: () => Promise<string>
  readonly consumeFile: (filePath: string) => Promise<string>
  readonly workingDirectory: string
}) {
  const requestPath = option(input.arguments, 'request-file') ?? ''
  const json =
    requestPath === '-' ? await input.consumeStdin() : await input.consumeFile(requestPath)
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (cause) {
    throw new Error('The typed request is not valid JSON.', { cause })
  }
  const payload = decodeLocalSessionCommandPayload(value)
  return assertRequestMatchesCommand({
    command: input.command,
    arguments: input.arguments,
    payload,
    workingDirectory: input.workingDirectory,
  })
}

async function resolveTextSource(input: {
  readonly source: string
  readonly arguments: ParsedArguments
  readonly consumeStdin: () => Promise<string>
  readonly consumeFile: (filePath: string) => Promise<string>
}) {
  if (input.source === 'text') return option(input.arguments, 'text') ?? ''
  if (input.source === 'stdin') return input.consumeStdin()
  return input.consumeFile(option(input.arguments, 'input-file') ?? '')
}

export async function resolveSessionsCliMessageInput(
  command: string,
  arguments_: ParsedArguments,
  dependencies: {
    readonly readStdin?: () => Promise<string>
    readonly readFile?: (filePath: string) => Promise<string>
    readonly workingDirectory?: string
  } = {},
) {
  const sources = inputSources(arguments_)
  // request-respond takes --text, --stdin and --input-file as an answer, read with the request.
  if (command === 'request-respond') {
    const input: ResolvedSessionsCliInput = { arguments: arguments_ }
    return input
  }
  if (!MESSAGE_INPUT_COMMANDS.has(command)) {
    if (sources.length > 0) throw new Error(`${command} does not accept message input.`)
    const input: ResolvedSessionsCliInput = { arguments: arguments_ }
    return input
  }
  if (sources.length !== 1) {
    throw new Error(
      'Exactly one message input is required: --text, --stdin, --input-file, or --request-file.',
    )
  }
  if (arguments_.positionals.length !== 1) {
    throw new Error(`${command} accepts one target positional; provide message content explicitly.`)
  }
  const source = sources[0]
  const consumeStdin = dependencies.readStdin ?? readCliStdin
  const consumeFile = dependencies.readFile ?? readUtf8File
  if (source === 'request-file') {
    const payload = await resolveRequestPayload({
      command,
      arguments: arguments_,
      consumeStdin,
      consumeFile,
      workingDirectory: dependencies.workingDirectory ?? process.cwd(),
    })
    const input: ResolvedSessionsCliInput = { arguments: arguments_, payload }
    return input
  }
  const text = await resolveTextSource({
    source: source ?? '',
    arguments: arguments_,
    consumeStdin,
    consumeFile,
  })
  const input: ResolvedSessionsCliInput = { arguments: withResolvedText(arguments_, text) }
  return input
}
