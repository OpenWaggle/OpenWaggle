/** What a package-runner launch reads from the server's folder and the folders above it (D1.2). */
import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { sha256Hasher } from '../../platform/hashing'
import { fileText, pathExists } from '../../platform-file-access'
import { parsePackageRunnerCommand } from './mcp-package-runner-launch'
import { runPlatformEffect } from '../../../platform/platform-services'

/** `cwd` and each folder above it, nearest first. */
function* foldersUp(path: Path.Path, cwd: string) {
  for (let directory = path.resolve(cwd); ; directory = path.dirname(directory)) {
    yield directory
    if (path.dirname(directory) === directory) return
  }
}

/** Whether the package is installed in a project above `cwd`: a runner uses that copy. */
const installedNear = Effect.fnUntraced(function* (cwd: string, packageName: string) {
  const path = yield* Path.Path
  for (const directory of foldersUp(path, cwd)) {
    const manifest = path.join(directory, 'node_modules', ...packageName.split('/'), 'package.json')
    if (yield* pathExists(manifest)) return true
  }
  return false
})

/**
 * Package-manager files a runner reads from the server's folder and its parents: a project
 * `.npmrc` can name another registry, and `pnpm dlx` reads the nearest `pnpm-workspace.yaml`. Their
 * nearest copies, by content, so folders that read the same configuration share a resolution.
 */
const FOLDER_CONFIG_FILES = ['.npmrc', 'pnpm-workspace.yaml'] as const

export const folderConfigOf = Effect.fnUntraced(function* (cwd: string) {
  const path = yield* Path.Path
  const hash = sha256Hasher()
  for (const name of FOLDER_CONFIG_FILES) {
    for (const directory of foldersUp(path, cwd)) {
      const file = path.join(directory, name)
      if (!(yield* pathExists(file))) continue
      const text = yield* fileText(file).pipe(Effect.orElseSucceed(() => undefined))
      hash.update(text === undefined ? `${name}\0${file}\0` : `${name}\0${text}\0`)
      break
    }
  }
  return hash.digest('hex')
})

/** The runner launch the bypass may replace: not one the folder's own install answers. */
export async function runnerLaunchOf(input: {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
}) {
  const launch = await parsePackageRunnerCommand(input.command, input.args, input.cwd)
  if (!launch) return undefined
  return (await runPlatformEffect(installedNear(input.cwd, launch.packageName)))
    ? undefined
    : launch
}
