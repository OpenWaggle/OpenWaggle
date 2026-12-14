import fs from 'node:fs/promises'
import path from 'node:path'
import { vi } from 'vitest'
import { git } from './workspace-handoff-git.test-support'

/*
 * A person's Git hooks, as a test can watch them: each adds a line to a file when Git runs it.
 *
 * - `reference-transaction` runs for every ref a command writes.
 * - `post-index-change` runs each time a command writes the index. A `git status` that only
 *   refreshes the index runs it too, and a handoff reads a submodule with one, as the app does
 *   whenever it shows a Workspace's changes; how often depends on when the files were last
 *   written. Git tells the hook whether the command also wrote files (`read-tree`) or may have
 *   changed the flags of an entry (`update-index`), which no read does, so the hook here writes
 *   its line only then.
 */

const EXECUTABLE = 0o755
export const REF_HOOK = 'reference-transaction'
const INDEX_HOOK = 'post-index-change'
/** The folder a handoff's own Git commands are pointed at, in a Git directory. */
export const NO_HOOKS_FOLDER = 'openwaggle-no-hooks'

/**
 * Writes the two hooks into `folder`. Each adds `<hook> <folder Git ran it in>` to `log`: the ref
 * hook once per command, when the refs are written.
 */
async function writeHooks(folder: string, log: string) {
  await fs.mkdir(folder, { recursive: true })
  const line = `printf '%s %s\\n' "$(basename "$0")" "$(pwd -P)" >> '${log}'`
  await Promise.all([
    fs.writeFile(
      path.join(folder, REF_HOOK),
      `#!/bin/sh\ncat > /dev/null\nif [ "$1" = committed ]; then ${line}; fi\n`,
      { mode: EXECUTABLE },
    ),
    fs.writeFile(
      path.join(folder, INDEX_HOOK),
      `#!/bin/sh\nif [ "$1$2" != 00 ]; then ${line}; fi\n`,
      { mode: EXECUTABLE },
    ),
  ])
}

/** What the hooks that write to `log` ran for since the log was last read, one line per run. */
export async function hookRuns(log: string) {
  const text = await fs.readFile(log, 'utf8').catch(() => '')
  await fs.rm(log, { force: true })
  return text.split('\n').filter((line) => line !== '')
}

/** The ways a person gives a repository its hooks. */
export const WAYS = [
  {
    way: "in the repository's own hooks folder",
    install: async (checkout: string, log: string) => {
      const hooks = await git(checkout, [
        'rev-parse',
        '--path-format=absolute',
        '--git-path',
        'hooks',
      ])
      await writeHooks(hooks, log)
    },
  },
  {
    // As a person points every repository at one folder of hooks, here in this repository's own
    // settings and never in the person's.
    way: "in a folder the repository's core.hooksPath names",
    install: async (checkout: string, log: string) => {
      const hooks = `${log}-hooks`
      await writeHooks(hooks, log)
      await git(checkout, ['config', 'core.hooksPath', hooks])
    },
  },
] as const

/**
 * Gives every repository the hooks, the way a person does for all of theirs: `core.hooksPath` in
 * a file of the test's own that stands in for `~/.gitconfig` while the test runs, so that file is
 * neither read nor written. Undo with `vi.unstubAllEnvs()`.
 */
export async function hooksForEveryRepository(temporaryRoot: string, log: string) {
  const hooks = path.join(temporaryRoot, 'hooks-of-the-person')
  await writeHooks(hooks, log)
  const settings = path.join(temporaryRoot, 'gitconfig-of-the-test')
  await fs.writeFile(settings, `[core]\n\thooksPath = ${hooks}\n`)
  vi.stubEnv('GIT_CONFIG_GLOBAL', settings)
}

/** A change the person makes their own way: a branch at the checkout's commit. */
export function personWritesRef(checkout: string) {
  return git(checkout, ['update-ref', 'refs/heads/of-the-person', 'HEAD'])
}

/** Every `openwaggle-no-hooks` folder left under `folder`. */
export async function noHooksFoldersUnder(folder: string) {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && entry.name === NO_HOOKS_FOLDER)
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
}
