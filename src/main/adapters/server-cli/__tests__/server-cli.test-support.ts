import path from 'node:path'
import * as Effect from 'effect/Effect'
import type { CommandOutcome, ServerSystem } from '../systemd-service'

export interface FakeServerOptions {
  readonly platform?: NodeJS.Platform
  readonly files?: Readonly<
    Record<string, { readonly content: string; readonly executable?: boolean }>
  >
  readonly uid?: number
  readonly userDataDir?: string
  readonly xdgDataHome?: string
  /** Symbolic links: each path and the real path it resolves to. */
  readonly links?: Readonly<Record<string, string>>
  readonly envPath?: string
  readonly currentStandaloneLauncher?: string
  readonly onExec?: (command: string, args: readonly string[]) => CommandOutcome
  readonly onInteractive?: (command: string, args: readonly string[]) => number
}

export function createFakeServerSystem(options: FakeServerOptions = {}) {
  const files = new Map<string, { content: string; executable: boolean }>()
  for (const [filePath, entry] of Object.entries(options.files ?? {})) {
    files.set(filePath, { content: entry.content, executable: Boolean(entry.executable) })
  }
  const execCalls: {
    readonly command: string
    readonly args: readonly string[]
    readonly timeoutMs?: number
  }[] = []
  const interactiveCalls: { readonly command: string; readonly args: readonly string[] }[] = []
  const removed: string[] = []

  const system: ServerSystem = {
    platform: options.platform ?? 'linux',
    homeDir: '/home/ada',
    xdgConfigHome: '/home/ada/.config',
    xdgDataHome: options.xdgDataHome ?? '/home/ada/.local/share',
    xdgCacheHome: '/home/ada/.cache',
    xdgStateHome: '/home/ada/.local/state',
    userDataDir: options.userDataDir ?? '/home/ada/.config/openwaggle',
    username: 'ada',
    uid: options.uid ?? 1000,
    envPath: options.envPath,
    currentStandaloneLauncher: options.currentStandaloneLauncher,
    exists: (filePath) =>
      Effect.sync(
        () =>
          files.has(filePath) || [...files.keys()].some((key) => key.startsWith(`${filePath}/`)),
      ),
    isExecutable: (filePath) => Effect.sync(() => files.get(filePath)?.executable === true),
    readFile: (filePath) => Effect.sync(() => files.get(filePath)?.content ?? null),
    realPath: (filePath) => Effect.sync(() => options.links?.[filePath] ?? filePath),
    writeFile: (filePath, content, mode) =>
      Effect.sync(() => {
        files.set(filePath, { content, executable: (mode & 0o111) !== 0 })
      }),
    removePath: (filePath) =>
      Effect.sync(() => {
        removed.push(filePath)
        files.delete(filePath)
        for (const key of [...files.keys()]) {
          if (key.startsWith(`${filePath}/`)) files.delete(key)
        }
      }),
    exec: (command, args, execOptions) =>
      Effect.sync(() => {
        execCalls.push(
          execOptions?.timeoutMs === undefined
            ? { command, args }
            : { command, args, timeoutMs: execOptions.timeoutMs },
        )
        return options.onExec?.(command, args) ?? { exitCode: 0, stdout: '', stderr: '' }
      }),
    runInteractive: (command, args) =>
      Effect.sync(() => {
        interactiveCalls.push({ command, args })
        return options.onInteractive?.(command, args) ?? 0
      }),
    join: (...parts) => path.posix.join(...parts),
  }

  return { system, files, execCalls, interactiveCalls, removed }
}
