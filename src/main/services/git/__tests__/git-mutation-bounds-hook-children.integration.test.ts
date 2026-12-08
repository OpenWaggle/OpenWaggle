import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { commitGitReportingTreeChange } from '../commit'
import { runBoundedGitMutation } from '../git-mutation-bounds'
import { createStackedActionDeps } from '../stacked-action-run'
import { runStackedGitAction } from '../stacked-action-service'
import { createRepositoryWithWorktree } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Far longer than any bound below, so only the bound can end the hook and its child. */
const HOOK_CHILD_SECONDS = 120
/** Long enough for Git to reach the hook on a loaded machine, far below the hook's own run. */
const SHORT_LIMIT_MS = 4_000
const SHORT_GRACE_MS = 2_000
/** How long the hook may take to start before the case fails rather than waits. */
const HOOK_START_WAIT_MS = 30_000
const POLL_MS = 50

const startedPids: number[] = []

afterEach(() => {
  // A failing case must not leave its sleeps behind on the machine.
  for (const pid of startedPids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function readPid(file: string) {
  const deadline = Date.now() + HOOK_START_WAIT_MS
  while (Date.now() < deadline) {
    const text = await readFile(file, 'utf8').catch(() => '')
    const pid = Number.parseInt(text.trim(), 10)
    if (Number.isInteger(pid) && pid > 0) return pid
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`The hook never wrote ${path.basename(file)}.`)
}

/**
 * A repository whose pre-commit hook starts a long-lived child and waits for it, as a hook that
 * runs a slow linter or a prompt does. The hook and the child write their pids beside `.git`.
 */
async function repositoryWithHookChild() {
  const { repository } = await createRepositoryWithWorktree()
  const hookPid = path.join(repository, '.git', 'hook.pid')
  const childPid = path.join(repository, '.git', 'hook-child.pid')
  const hook = path.join(repository, '.git', 'hooks', 'pre-commit')
  await writeFile(
    hook,
    `#!/bin/sh\necho $$ > "${hookPid}"\nsleep ${String(HOOK_CHILD_SECONDS)} &\necho $! > "${childPid}"\nwait\n`,
  )
  await chmod(hook, 0o755)
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  return { repository, hookPid, childPid }
}

function commit(repository: string) {
  return commitGitReportingTreeChange(repository, {
    message: 'Never lands',
    amend: false,
    paths: ['seed.txt'],
  })
}

/** Both pids, once the hook has started its child; remembered so teardown can end them. */
async function hookProcesses(fixture: { readonly hookPid: string; readonly childPid: string }) {
  const pids = { hook: await readPid(fixture.hookPid), child: await readPid(fixture.childPid) }
  startedPids.push(pids.hook, pids.child)
  return pids
}

/*
 * A Git child that passes its bound is killed (ADR 0079). A hook runs as Git's child and may start
 * children of its own; they must end too, or a hook that waits forever outlives the Git it ran for
 * and keeps the machine busy. They must be gone by the time the mutation answers, since the
 * repository's lock is released then. These cases run real Git with a real hook; Windows ends the
 * tree with `taskkill /T /F`, which these cases do not cover.
 */
describe.skipIf(process.platform === 'win32')('a bounded Git child and its hook', () => {
  it(
    'ends the hook and its child when the child limit passes',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const fixture = await repositoryWithHookChild()
      const outcome = runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(fixture.repository))
      const pids = await hookProcesses(fixture)

      expect((await outcome).stopped).toBe('limit')
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )

  it(
    'ends the hook and its child a grace after the Host starts draining',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const fixture = await repositoryWithHookChild()
      const outcome = runBoundedGitMutation(60_000, () => commit(fixture.repository), {
        isDraining: () => true,
        graceMs: SHORT_GRACE_MS,
      })
      const pids = await hookProcesses(fixture)

      expect((await outcome).stopped).toBe('host-stopping')
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )

  it(
    'ends the hook and its child of a cancelled stacked action at its limit',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const fixture = await repositoryWithHookChild()
      let cancelled = false
      const outcome = runBoundedGitMutation(SHORT_LIMIT_MS, () =>
        runStackedGitAction(
          createStackedActionDeps(),
          fixture.repository,
          { action: 'commit', commitMessage: 'Never lands', paths: ['seed.txt'] },
          () => undefined,
          () => cancelled,
        ),
      )
      const pids = await hookProcesses(fixture)
      // A cancel is checked between steps; the commit's hook is already running.
      cancelled = true

      const { value, stopped } = await outcome
      expect(stopped).toBe('limit')
      expect(value.ok).toBe(false)
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )
})
