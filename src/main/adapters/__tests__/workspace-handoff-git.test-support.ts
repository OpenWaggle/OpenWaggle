import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect } from 'vitest'
import { runGit } from '../git/run-git'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'

export const REAL_GIT_TEST_TIMEOUT_MS = 60_000

export async function git(cwd: string, args: string[]) {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

/** A repository with one commit holding `src/e.txt` and `old.txt`, in a temporary root. */
export async function createHandoffRepository() {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-handoff-config-'))
  const repository = path.join(temporaryRoot, 'repository')
  await fs.mkdir(path.join(repository, 'src'), { recursive: true })
  await git(repository, ['init', '-b', 'main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'test@openwaggle.local'])
  await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'one\n')
  await fs.writeFile(path.join(repository, 'old.txt'), 'moved\n')
  await git(repository, ['add', '.'])
  await git(repository, ['commit', '-m', 'initial'])
  return { temporaryRoot, repository }
}

/** Hands the repository's Workspace off to a new worktree, which it returns. */
export async function handOffToNewWorktree(input: {
  readonly temporaryRoot: string
  readonly repository: string
  readonly projectPath?: string
}) {
  const projectPath = input.projectPath ?? input.repository
  const seed = await captureWorkspaceHandoffSeed({
    projectPath,
    workingPath: input.repository,
    workspaceId: 'workspace-config',
  })
  const target = path.join(input.temporaryRoot, 'target')
  const created = await createGitWorktree(input.repository, {
    path: target,
    branch: 'ow/session-workspace-config',
    baseRef: seed.sourceHead,
  })
  expect(created.ok).toBe(true)
  await applyWorkspaceHandoffSeed({
    projectPath,
    workingPath: target,
    sourceHead: seed.sourceHead,
    snapshotRef: seed.snapshotRef,
  })
  return target
}
