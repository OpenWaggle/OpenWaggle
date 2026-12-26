import type { SourceControlCli } from '@shared/types/source-control'
import { readEnvironmentVariables } from '../../env'
import { platformPath } from '../../platform/platform-services'
import { pathExists } from '../git/platform-files'
import { homeDirectory } from '../platform/platform-info'

/*
 * Where TanStack Source's `src` is and how to start it. Its install scripts put `src.mjs` in
 * `~/.source/bin`, or `%LOCALAPPDATA%\TanStackSource\bin` on Windows, beside a shim that runs
 * `node <folder>/src.mjs` (a `sh` script, or `src.cmd` on Windows). OpenWaggle runs the same
 * `node` command: Node starts no `.cmd` without a shell, and another tool on PATH may be called
 * `src` too (Sourcegraph's CLI is).
 */

/** The folder the install script of this platform puts `src` in. */
export function tanstackSourceCliDirectory(platform: NodeJS.Platform = process.platform) {
  const path = platformPath()
  if (platform !== 'win32') return path.join(homeDirectory(), '.source', 'bin')
  const localAppData =
    readEnvironmentVariables(['LOCALAPPDATA']).LOCALAPPDATA ??
    path.join(homeDirectory(), 'AppData', 'Local')
  return path.join(localAppData, 'TanStackSource', 'bin')
}

/** `node <folder>/src.mjs` when the install folder holds it, else `src` from PATH. */
export async function tanstackSourceCliCommand(directory = tanstackSourceCliDirectory()) {
  const entry = platformPath().join(directory, 'src.mjs')
  const command = (await pathExists(entry))
    ? { command: 'node', args: [entry] }
    : { command: 'src', args: [] }
  return command
}

/** The program and arguments that run `cli` with `args`; `src` as {@link tanstackSourceCliCommand}. */
export async function sourceControlCliInvocation(cli: SourceControlCli, args: readonly string[]) {
  if (cli !== 'src') return { command: cli, args }
  const found = await tanstackSourceCliCommand()
  return { command: found.command, args: [...found.args, ...args] }
}
