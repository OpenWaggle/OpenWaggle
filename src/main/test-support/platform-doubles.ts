/**
 * Platform services a test answers or alters (ADR 0083), installed in place of the platform's: a
 * child process spawner, so `runGit`, `streamGit` and every other child of main code reach the
 * test's answer instead of a program, and file operations a test gives. Every other service stays
 * Node's. `platform-file-system.ts` holds the file system's doubles; every child process double
 * of the tests builds its handle with `fakeChildHandle`.
 */
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as PlatformError from 'effect/PlatformError'
import * as Redacted from 'effect/Redacted'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import type * as ChildProcess from 'effect/process/ChildProcess'
import {
  ChildProcessSpawner,
  ExitCode,
  type ExitStatus,
  makeHandle,
  make as makeSpawner,
  ProcessId,
} from 'effect/process/ChildProcessSpawner'
import { installPlatformServices } from '../platform/platform-services'
import { nodePlatformServices } from './platform-file-system'

export interface FakeChildRun {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string | undefined
  readonly env: Readonly<Record<string, string | undefined>> | undefined
  /** What the caller wrote to the child's standard input; undefined when it wrote nothing. */
  readonly input: string | undefined
}

export interface FakeChildAnswer {
  readonly stdout?: string
  readonly stderr?: string
  /** The exit code; 0 when neither it nor `signal` is given. */
  readonly code?: number
  readonly signal?: ChildProcess.Signal
  /** The child cannot start, for this reason. */
  readonly notStarted?: PlatformError.SystemErrorTag
  readonly pid?: number
}

/** Answers one child; a Promise holds the child running until it settles. */
export type FakeChildProcess = (run: FakeChildRun) => FakeChildAnswer | Promise<FakeChildAnswer>

const FIRST_PID = 70_000
let nextPid = FIRST_PID

const bytes = (text: string | undefined) =>
  text === undefined || text === '' ? Stream.empty : Stream.make(new TextEncoder().encode(text))

function inputOf(options: ChildProcess.CommandOptions) {
  const stdin = options.stdin
  if (!Stream.isStream(stdin)) return Effect.succeed(undefined)
  return Stream.runCollect(stdin).pipe(
    Effect.map((chunks) => {
      const decoder = new TextDecoder()
      return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('')
    }),
    Effect.orDie,
  )
}

function plainEnvironment(env: ChildProcess.CommandOptions['env']) {
  if (env === undefined) return undefined
  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => [
      name,
      value === undefined || typeof value === 'string' ? value : Redacted.value(value),
    ]),
  )
}

function exitStatusOf(answer: FakeChildAnswer) {
  const status: ExitStatus =
    answer.signal === undefined
      ? { _tag: 'Exited', code: ExitCode(answer.code ?? 0) }
      : { _tag: 'Signaled', signal: answer.signal }
  return status
}

const SIGNALED_EXIT_CODE = 1

/**
 * The handle of a child that starts nothing: it has exited with `status` (or runs until its scope
 * closes, for `running`), wrote `stdout` and `stderr`, and takes any input.
 */
export function fakeChildHandle(input: {
  readonly pid: number
  readonly status: ExitStatus | 'running'
  readonly stdout?: Stream.Stream<Uint8Array>
  readonly stderr?: Stream.Stream<Uint8Array>
}) {
  const { status } = input
  const stdout = input.stdout ?? Stream.empty
  const stderr = input.stderr ?? Stream.empty
  const exitStatus = status === 'running' ? Effect.never : Effect.succeed(status)
  const code = status !== 'running' && status._tag === 'Exited' ? status.code : SIGNALED_EXIT_CODE
  return makeHandle({
    pid: ProcessId(input.pid),
    exitCode: Effect.as(exitStatus, ExitCode(code)),
    exitStatus,
    isRunning: Effect.succeed(status === 'running'),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout,
    stderr,
    all: Stream.concat(stdout, stderr),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  })
}

function fakeSpawner(answer: FakeChildProcess) {
  return makeSpawner((command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') {
        return yield* Effect.die(new Error('A piped command has no fake.'))
      }
      const run: FakeChildRun = {
        command: command.command,
        args: command.args.map(String),
        cwd: command.options.cwd,
        env: plainEnvironment(command.options.env),
        input: yield* inputOf(command.options),
      }
      const answered = yield* Effect.promise(async () => answer(run))
      if (answered.notStarted !== undefined) {
        return yield* Effect.fail(
          PlatformError.systemError({
            _tag: answered.notStarted,
            module: 'ChildProcess',
            method: 'spawn',
            pathOrDescriptor: command.command,
          }),
        )
      }
      return fakeChildHandle({
        pid: answered.pid ?? (nextPid += 1),
        status: exitStatusOf(answered),
        stdout: bytes(answered.stdout),
        stderr: bytes(answered.stderr),
      })
    }),
  )
}

/** Answers every child main code starts with `answer`, until `restoreNodePlatformServices`. */
export function installFakeChildProcesses(answer: FakeChildProcess) {
  installPlatformServices(
    Context.add(nodePlatformServices(), ChildProcessSpawner, fakeSpawner(answer)),
  )
}

/** What a test is told of the children main code starts and the files it reads, as they run. */
export interface PlatformWatch {
  readonly spawned?: (command: string, args: readonly string[]) => void
  readonly readFile?: (file: string) => void
}

type Spawner = ChildProcessSpawner['Service']

/**
 * Lets main code's children and file operations go to the platform's own but for those a test
 * alters, which may call the real ones, until `restoreNodePlatformServices`.
 */
export function installAlteredPlatform(alter: {
  readonly fileSystem?: (real: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>
  readonly spawn?: (real: Spawner) => Spawner['spawn']
  /** Answers every child in place of the platform's spawner. */
  readonly children?: FakeChildProcess
}) {
  const services = nodePlatformServices()
  const realFs = Context.get(services, FileSystem.FileSystem)
  const realSpawner = Context.get(services, ChildProcessSpawner)
  const fs: FileSystem.FileSystem = { ...realFs, ...alter.fileSystem?.(realFs) }
  const spawner =
    alter.children !== undefined
      ? fakeSpawner(alter.children)
      : alter.spawn === undefined
        ? realSpawner
        : makeSpawner(alter.spawn(realSpawner))
  installPlatformServices(
    Context.add(Context.add(services, ChildProcessSpawner, spawner), FileSystem.FileSystem, fs),
  )
}

/**
 * Lets main code's children and file reads go to the platform's own, after telling `watch` of
 * each, until `restoreNodePlatformServices`.
 */
export function installWatchedPlatform(watch: PlatformWatch) {
  installAlteredPlatform({
    spawn: (real) => (command) => {
      if (command._tag === 'StandardCommand') {
        watch.spawned?.(command.command, command.args.map(String))
      }
      return real.spawn(command)
    },
    fileSystem: (real) => ({
      readFile: (file) => {
        watch.readFile?.(file)
        return real.readFile(file)
      },
      readFileString: (file, encoding) => {
        watch.readFile?.(file)
        return real.readFileString(file, encoding)
      },
    }),
  })
}
