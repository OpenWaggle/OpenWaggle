import { afterEach, describe, expect, it } from 'vitest'
import { PackageRunnerBypass } from '../mcp-package-runner-bypass'
import { parsePackageRunnerCommand, probeCommand } from '../mcp-package-runner-launch'
import { probeSpawnOf, windowsCommandPath } from '../mcp-package-runner-probe'
import { launchInput, memoryStore, removeScratchDirectories } from './package-runner-fixtures'

afterEach(removeScratchDirectories)

/**
 * What `cmd.exe /d /s /c "<line>"` hands the program: the outer quotes stripped, each escaping `^`
 * outside quotes dropped. It fails where an unescaped `&`, `|`, `<` or `>` outside quotes would
 * end the command, and on unbalanced quotes.
 */
function cmdUnescaped(line: string) {
  expect(line.startsWith('"') && line.endsWith('"')).toBe(true)
  const inner = line.slice(1, -1)
  let unescaped = ''
  let quoted = false
  for (let index = 0; index < inner.length; index += 1) {
    const character = inner[index] ?? ''
    if (character === '^' && !quoted) {
      unescaped += inner[index + 1] ?? ''
      index += 1
      continue
    }
    if (character === '"') quoted = !quoted
    if (!quoted && '&|<>'.includes(character)) throw new Error(`cmd splits at ${character}`)
    unescaped += character
  }
  expect(quoted).toBe(false)
  return unescaped
}

/** A run of backslashes at `index`: what it stands for, and how many characters it spans. */
function backslashRun(commandLine: string, index: number) {
  const slashes = /^\\+/u.exec(commandLine.slice(index))?.[0].length ?? 1
  const beforeQuote = commandLine[index + slashes] === '"'
  if (!beforeQuote) return { text: '\\'.repeat(slashes), length: slashes }
  // Backslashes double before a quote; an odd one escapes the quote itself.
  const escapesQuote = slashes % 2 === 1
  return {
    text: '\\'.repeat(Math.floor(slashes / 2)) + (escapesQuote ? '"' : ''),
    length: escapesQuote ? slashes + 1 : slashes,
  }
}

interface ArgumentsState {
  readonly args: string[]
  current: string | undefined
  inQuotes: boolean
}

/** Reads the character at `index` into `state`; returns how many characters it consumed. */
function readCharacter(state: ArgumentsState, commandLine: string, index: number) {
  const character = commandLine[index] ?? ''
  if (character === '\\') {
    const run = backslashRun(commandLine, index)
    state.current = (state.current ?? '') + run.text
    return run.length
  }
  if (character === '"') {
    state.inQuotes = !state.inQuotes
    state.current ??= ''
    return 1
  }
  if (character === ' ' && !state.inQuotes) {
    if (state.current !== undefined) state.args.push(state.current)
    state.current = undefined
    return 1
  }
  state.current = (state.current ?? '') + character
  return 1
}

/** The arguments a C runtime reads from a command line. */
function cRuntimeArguments(commandLine: string) {
  const state: ArgumentsState = { args: [], current: undefined, inQuotes: false }
  for (let index = 0; index < commandLine.length;) {
    index += readCharacter(state, commandLine, index)
  }
  if (state.current !== undefined) state.args.push(state.current)
  return state.args
}

function argumentsCmdPasses(line: string) {
  return cRuntimeArguments(cmdUnescaped(line))
}

describe('package runner probe on Windows (review P1-2)', () => {
  const launch = parsePackageRunnerCommand('npx', ['-y', '@scope/server@^1.2.0||>=2<3&x'])

  it('builds a cmd.exe line that hands the runner its exact arguments', async () => {
    const parsed = await launch
    if (!parsed) throw new Error('not a runner launch')
    const npx = 'C:\\Program Files\\nodejs\\npx.cmd'
    // The probe's path holds spaces when the app is installed under Program Files.
    const probeScript =
      'C:\\Program Files\\OpenWaggle\\resources\\app.asar.unpacked\\out\\main\\probe.cjs'
    const probe = probeCommand(npx, parsed, probeScript)
    const spawned = await probeSpawnOf(
      { ...probe, cwd: 'C:\\work', env: { PATH: 'C:\\nodejs', ComSpec: 'C:\\cmd.exe' } },
      'win32',
    )

    // Node runs `C:\cmd.exe /d /s /c "<command>"` for a `shell` named `cmd.exe`.
    expect(spawned.shell).toBe('C:\\cmd.exe')
    expect(spawned.args).toEqual([])
    expect(argumentsCmdPasses(`"${spawned.command}"`)).toEqual([npx, ...probe.args])
    expect(probe.args.slice(-2)).toEqual(['node', probeScript])
  })

  // `mcp.json` names the runner `npx`. Started as a quoted bare name, `npx.cmd` read `%~dp0` as the
  // working folder, looked for `npx-cli.js` there, and every probe failed with MODULE_NOT_FOUND.
  it.each([
    {
      name: 'the first PATH folder holding the command with a PATHEXT extension',
      command: 'npx',
      runs: 'C:\\Program Files\\nodejs\\npx.CMD',
    },
    {
      name: 'a command that already has its extension',
      command: 'npx.cmd',
      runs: 'C:\\Program Files\\nodejs\\npx.cmd',
    },
    {
      name: 'a dotted command with a PATHEXT extension added',
      command: 'npx.v2',
      runs: 'C:\\Later\\npx.v2.EXE',
    },
    { name: 'a command PATH does not hold, unchanged', command: 'pnpm', runs: 'pnpm' },
    { name: 'a command with a folder, unchanged', command: 'C:\\n\\npx', runs: 'C:\\n\\npx' },
  ])('runs $name', async ({ command, runs }) => {
    // Windows file names ignore case.
    const files = new Set([
      'c:\\program files\\nodejs\\npx.cmd',
      'c:\\program files\\nodejs\\npx',
      'c:\\later\\npx.exe',
      'c:\\later\\npx.v2.exe',
    ])
    const spawned = await probeSpawnOf(
      {
        command,
        args: ['--yes'],
        cwd: 'C:\\work',
        // Windows names it `Path`; a PATH entry may be quoted, and `.CMD` comes before the
        // extensionless shell script npm installs beside it.
        env: { Path: 'C:\\Empty;;"C:\\Program Files\\nodejs";C:\\Later', PATHEXT: '.EXE;.CMD' },
      },
      'win32',
      (file) => files.has(file.toLowerCase()),
    )

    expect(argumentsCmdPasses(`"${spawned.command}"`)).toEqual([runs, '--yes'])
  })

  it('tries the default extensions when PATHEXT is empty', async () => {
    const npx = 'C:\\nodejs\\npx.CMD'
    expect(
      await windowsCommandPath('npx', { PATH: 'C:\\nodejs', PATHEXT: '' }, (file) => file === npx),
    ).toBe(npx)
  })

  // An npm cmd-shim re-reads its arguments through `cmd.exe`; a shim PATH leads to keeps the
  // double escape a shim named by its path gets.
  it('escapes the arguments of a cmd-shim found on PATH twice', async () => {
    const shim = 'C:\\project\\node_modules\\.bin\\server.cmd'
    const spawned = await probeSpawnOf(
      {
        command: 'server',
        args: ['a&b'],
        cwd: 'C:\\work',
        env: { PATH: 'C:\\project\\node_modules\\.bin' },
      },
      'win32',
      (file) => file.toLowerCase() === shim.toLowerCase(),
    )

    expect(spawned.command).toBe('"C:\\project\\node_modules\\.bin\\server.CMD" ^^^"a^^^&b^^^"')
  })

  it('spawns the runner itself, with no shell, elsewhere', async () => {
    const spawned = await probeSpawnOf(
      { command: 'npx', args: ['a|b'], cwd: '/w', env: {} },
      'darwin',
    )
    expect(spawned).toEqual({ command: 'npx', args: ['a|b'] })
  })

  it('does not probe again, or wait, after a probe failed', async () => {
    let probes = 0
    const bypass = new PackageRunnerBypass({
      store: memoryStore(),
      probe: async () => {
        probes += 1
        throw new Error('cmd.exe split the probe')
      },
    })
    await bypass.prepare(launchInput, 5_000)
    await bypass.prepare(launchInput, 5_000)
    bypass.launch(launchInput)
    await bypass.settled()
    expect(probes).toBe(1)

    // Settings' check probes again.
    bypass.launch(launchInput, { refresh: true })
    await bypass.settled()
    expect(probes).toBe(2)
  })
})
