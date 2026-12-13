/** Real-git hooks that start processes, and the helpers the bounded-Git tests read them with. */
import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach } from 'vitest'
import { commitGitReportingTreeChange } from '../commit'
import { createRepositoryWithWorktree } from './commit.test-harness'

/** Far longer than any bound the tests use, so only a bound or a test's teardown ends them. */
export const HOOK_CHILD_SECONDS = 120
/** How long a hook may take to start before the case fails rather than waits. */
const HOOK_START_WAIT_MS = 30_000
const POLL_MS = 50

const startedPids: number[] = []

afterEach(() => {
  // A case must not leave its sleeps behind on the machine.
  for (const pid of startedPids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

export function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The pid a hook wrote to `file`, remembered so teardown can end it. */
export async function readPid(file: string) {
  const deadline = Date.now() + HOOK_START_WAIT_MS
  while (Date.now() < deadline) {
    const text = await readFile(file, 'utf8').catch(() => '')
    const pid = Number.parseInt(text.trim(), 10)
    if (Number.isInteger(pid) && pid > 0) {
      startedPids.push(pid)
      return pid
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`The hook never wrote ${path.basename(file)}.`)
}

/** A repository with `seed.txt` changed and the given hook scripts installed. */
export async function repositoryWithHooks(hooks: Readonly<Record<string, string>>) {
  const { repository } = await createRepositoryWithWorktree()
  for (const [name, script] of Object.entries(hooks)) {
    const hook = path.join(repository, '.git', 'hooks', name)
    await writeFile(hook, `#!/bin/sh\n${script}`)
    await chmod(hook, 0o755)
  }
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  return repository
}

/** Where a hook writes a pid, beside `.git`. */
export function pidFile(repository: string, name: string) {
  return path.join(repository, '.git', `${name}.pid`)
}

/** A hook line that starts a long sleep in the background and writes its pid as `name`. */
export function backgroundSleep(name: string) {
  // Hooks run in the repository's root, so `.git` is beside them.
  return `sleep ${String(HOOK_CHILD_SECONDS)} &\necho $! > .git/${name}.pid\n`
}

/** Hook lines that write the hook's pid, start a long sleep and wait for it, as a slow linter does. */
export function waitingHook() {
  return `echo $$ > .git/hook.pid\n${backgroundSleep('hook-child')}wait\n`
}

export function commit(repository: string) {
  return commitGitReportingTreeChange(repository, {
    message: 'Hooked commit',
    amend: false,
    paths: ['seed.txt'],
  })
}
