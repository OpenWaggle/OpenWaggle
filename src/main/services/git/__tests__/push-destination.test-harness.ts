/** Real-Git fixtures for the push destination tests: a clone tracking main, or with only an upstream. */
import { execFile as execFileCallback } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach } from 'vitest'

export const execFile = promisify(execFileCallback)
const IDENTITY = [
  '-c',
  'user.name=OpenWaggle Tests',
  '-c',
  'user.email=tests@openwaggle.ai',
] as const
export const REAL_GIT_TEST_TIMEOUT_MS = 30_000

let workspace: string | null = null

/** The temporary folder of the current fixture, removed after each test. */
export function workspaceRoot() {
  return workspace ?? ''
}

afterEach(async () => {
  if (workspace) await rm(workspace, { force: true, recursive: true })
  workspace = null
})

export async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFile('git', [...IDENTITY, ...args], { cwd })
  return stdout.trim()
}

/**
 * A clone on `feature`, deliberately fetching from `origin/main`, with a configurable push.default.
 *
 * This is the shape that distinguishes fetch tracking from push intent: current writes `feature`, while
 * upstream writes `main` from the same checked-out branch.
 */
export async function repositoryTrackingMain(pushDefault: 'current' | 'upstream' = 'current') {
  const root = await mkdtemp(path.join(tmpdir(), 'openwaggle-push-'))
  workspace = root
  const remote = path.join(root, 'remote')
  const work = path.join(root, 'work')
  await git(root, ['init', '--quiet', '--bare', '-b', 'main', remote])
  await git(root, ['clone', '--quiet', remote, work])
  await writeFile(path.join(work, 'a.txt'), 'base\n')
  await git(work, ['add', '--all'])
  await git(work, ['commit', '-m', 'base'])
  await git(work, ['push', '--quiet', '-u', 'origin', 'main'])
  /*
   * Records `refs/remotes/origin/HEAD`, which is what a real clone of a non-empty repository has. Without it the
   * default branch is unknown and every ref counts as the default by the fail-closed rule, which would make this
   * fixture prove nothing about the destination.
   */
  await git(work, ['remote', 'set-head', 'origin', 'main'])
  await git(work, ['checkout', '--quiet', '-b', 'feature'])
  await writeFile(path.join(work, 'b.txt'), 'feature\n')
  await git(work, ['add', '--all'])
  await git(work, ['commit', '-m', 'feature work'])
  await git(work, ['branch', '--set-upstream-to=origin/main', 'feature'])
  /*
   * `current` rather than `upstream`, because it is the setting that makes the two forms differ: a bare
   * `git push` writes `origin/feature` while the upstream the app resolved - and the confirmation was shown for -
   * is `origin/main`. Verified against real git, which created a new `feature` branch on the remote.
   */
  await git(work, ['config', 'push.default', pushDefault])
  return { remote, work }
}

export async function repositoryWithUpstreamOnly() {
  const root = await mkdtemp(path.join(tmpdir(), 'openwaggle-first-push-'))
  workspace = root
  const remote = path.join(root, 'remote')
  const work = path.join(root, 'work')
  await git(root, ['init', '--quiet', '--bare', '-b', 'main', remote])
  await git(root, ['clone', '--quiet', remote, work])
  await writeFile(path.join(work, 'a.txt'), 'base\n')
  await git(work, ['add', '--all'])
  await git(work, ['commit', '-m', 'base'])
  await git(work, ['push', '--quiet', '-u', 'origin', 'main'])
  await git(work, ['remote', 'rename', 'origin', 'upstream'])
  await git(work, ['checkout', '--quiet', '-b', 'feature'])
  await writeFile(path.join(work, 'b.txt'), 'feature\n')
  await git(work, ['add', '--all'])
  await git(work, ['commit', '-m', 'feature work'])
  return { remote, work }
}
