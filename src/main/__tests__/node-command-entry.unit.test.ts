import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindCommandProcess } from '../host-shell/command-process'

const mocks = vi.hoisted(() => ({
  exit: vi.fn<(code: number) => void>(),
  stdout: vi.fn(async (_text: string) => undefined),
  stderr: vi.fn(async (_output: NodeJS.WritableStream, _text: string) => undefined),
  delegate: vi.fn((_argv: readonly string[]) => true),
  command: vi.fn(),
}))

vi.mock('../cli-output-flush', () => ({ flushCliOutput: async () => undefined }))
vi.mock('../cli-stdout', () => ({ writeCliStdout: mocks.stdout, writeWritableChunk: mocks.stderr }))
vi.mock('../command-cli-entry', () => ({
  startCommandCliIfRequested: mocks.delegate,
  startTopLevelCommand: mocks.command,
}))

const { NO_DESKTOP_APP_MESSAGE, STANDALONE_UPDATE_MESSAGE, startNodeCommand } =
  await import('../node-command-entry')

const environment = {
  workingDirectory: path.resolve('/work'),
  homeDirectory: path.resolve('/home/ada'),
  path,
  pathKind: (absolutePath: string) =>
    absolutePath === path.resolve('/work/app') ? ('directory' as const) : ('missing' as const),
  isPackaged: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  bindCommandProcess({
    ready: async () => undefined,
    exit: mocks.exit,
    onQuitRequest: () => () => undefined,
    desktopAppRunning: async () => false,
  })
})

describe("the standalone build's command entry (ADR 0095)", () => {
  it.each([[[]], [['app']], [['openwaggle://sessions/session-1']]])(
    'answers that it has no desktop app for %j, with a usage exit',
    async (argv) => {
      startNodeCommand(argv, environment)

      await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(2))
      expect(mocks.stderr).toHaveBeenCalledWith(process.stderr, NO_DESKTOP_APP_MESSAGE)
    },
  )

  it('prints the version without a desktop app', async () => {
    startNodeCommand(['--version'], environment)

    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(0))
    expect(mocks.stdout).toHaveBeenCalledWith(expect.stringMatching(/\d/u))
  })

  it('runs the top-level commands and every command group', () => {
    startNodeCommand(['status', '--json'], environment)
    startNodeCommand(['hive', 'list'], environment)

    expect(mocks.command).toHaveBeenCalledWith('status', ['--json'])
    expect(mocks.delegate).toHaveBeenCalledWith(['hive', 'list'])
  })

  // ADR 0095: the standalone build updates by its install script until `openwaggle update` lands.
  it.each([[['update']], [['update', '--channel', 'beta']], [['help', 'update']]])(
    'answers %j with a clear message that updating is not in this build yet',
    async (argv) => {
      startNodeCommand(argv, environment)

      await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(2))
      expect(mocks.stderr).toHaveBeenCalledWith(process.stderr, STANDALONE_UPDATE_MESSAGE)
      expect(mocks.delegate).not.toHaveBeenCalled()
    },
  )

  it('refuses a command group it does not know as an unknown command', async () => {
    mocks.delegate.mockReturnValueOnce(false)
    startNodeCommand(['session-host-internal'], environment)

    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(2))
    expect(mocks.stderr).toHaveBeenCalledWith(
      process.stderr,
      "openwaggle: unknown command 'session-host-internal'.\n",
    )
  })

  // Neither opens a window nor updates here, so the help offers neither.
  it('prints help without the desktop app or its updater', async () => {
    startNodeCommand(['--help'], environment)

    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(0))
    const help = String(mocks.stdout.mock.calls[0]?.[0])
    expect(help).toContain('openwaggle <command> [args]   Run a command\n')
    expect(help).toContain('  hive ')
    expect(help).not.toContain('desktop app on')
    expect(help).not.toContain('Open the desktop app')
    expect(help).not.toMatch(/^ {2}update /mu)
  })
})
