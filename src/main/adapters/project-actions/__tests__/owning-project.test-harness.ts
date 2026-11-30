import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ActionManifest } from '@shared/types/action-definitions'
import { serializeActionManifest } from '../action-manifest-file'

const execFileAsync = promisify(execFile)
const IDENTITY = [
  '-c',
  'user.name=OpenWaggle Test',
  '-c',
  'user.email=test@openwaggle.invalid',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'init.defaultBranch=main',
]

export async function git(cwd: string, ...args: string[]) {
  return (await execFileAsync('git', [...IDENTITY, '-C', cwd, ...args])).stdout.trim()
}

export async function put(root: string, file: string, content: string) {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), content)
}

export const putManifest = (root: string, manifest: ActionManifest) =>
  put(root, '.openwaggle/actions.json', serializeActionManifest(manifest))

export async function commitAll(cwd: string, message: string) {
  await git(cwd, 'add', '-A')
  await git(cwd, 'commit', '-qm', message)
}

/** A repository with one commit, so worktrees can branch from it. */
export async function initRepository(directory: string) {
  await mkdir(directory, { recursive: true })
  await git(directory, 'init', '-q')
  await put(directory, 'README.md', 'initial\n')
  await commitAll(directory, 'initial')
}

export const addWorktree = (repository: string, directory: string, branch: string) =>
  git(repository, 'worktree', 'add', '-q', '-b', branch, directory)
