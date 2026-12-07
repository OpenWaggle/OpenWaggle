/** Real-Git fixtures for the managed worktree push tests: an isolated config, a clone and a worktree. */
import { execFile as execFileCallback } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, vi } from 'vitest'

const execFile = promisify(execFileCallback)
const IDENTITY = [
  '-c',
  'user.name=OpenWaggle Tests',
  '-c',
  'user.email=tests@openwaggle.ai',
] as const
/** Each case runs a few dozen real Git commands, which the parallel integration tier slows down. */
export const REAL_GIT_TEST_TIMEOUT_MS = 90_000
export const BRANCH = 'ow/session-1234abcd'

/** `unset` is Git's built-in default (simple), with no push.default in any config file. */
export const PUSH_DEFAULTS = ['unset', 'simple', 'current', 'upstream'] as const
export type PushDefault = (typeof PUSH_DEFAULTS)[number]

let workspace: string | null = null

beforeEach(async () => {
  /*
   * Isolate from the developer's own Git configuration: a global push.default or
   * branch.autoSetupMerge would decide these tests instead of the value each one sets.
   */
  const scratch = await mkdtemp(path.join(tmpdir(), 'openwaggle-worktree-push-config-'))
  const globalConfig = path.join(scratch, 'gitconfig')
  await writeFile(globalConfig, '')
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  workspace = scratch
})

afterEach(async () => {
  vi.unstubAllEnvs()
  if (workspace) await rm(workspace, { force: true, recursive: true })
  workspace = null
})

export async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFile('git', [...IDENTITY, ...args], { cwd })
  return stdout.trim()
}

export async function upstreamOf(cwd: string, branch: string) {
  return git(cwd, [
    'for-each-ref',
    '--format=%(upstream:remotename) %(upstream:remoteref)',
    `refs/heads/${branch}`,
  ])
}

/** A clone of a remote whose default branch is main, with `push.default` as given. */
export async function repository(pushDefault: PushDefault) {
  const root = workspace ?? ''
  const remote = path.join(root, 'remote.git')
  const work = path.join(root, 'work')
  await git(root, ['init', '--quiet', '--bare', '-b', 'main', remote])
  await git(root, ['clone', '--quiet', remote, work])
  await writeFile(path.join(work, 'a.txt'), 'base\n')
  await git(work, ['add', '--all'])
  await git(work, ['commit', '-m', 'base'])
  await git(work, ['push', '--quiet', '-u', 'origin', 'main'])
  await git(work, ['remote', 'set-head', 'origin', 'main'])
  if (pushDefault !== 'unset') await git(work, ['config', 'push.default', pushDefault])
  return { remote, work, worktree: path.join(root, 'session-worktree') }
}

export async function commitIn(worktree: string) {
  await writeFile(path.join(worktree, 'b.txt'), 'agent work\n')
  await git(worktree, ['add', '--all'])
  await git(worktree, ['commit', '-m', 'agent work'])
}

export async function legacyWorktree(pushDefault: PushDefault) {
  const fixture = await repository(pushDefault)
  // What older builds ran: the new branch tracks its base ref through branch.autoSetupMerge.
  await git(fixture.work, [
    'worktree',
    'add',
    '--quiet',
    '-b',
    BRANCH,
    fixture.worktree,
    'origin/main',
  ])
  expect(await upstreamOf(fixture.work, BRANCH)).toBe('origin refs/heads/main')
  await commitIn(fixture.worktree)
  return fixture
}
