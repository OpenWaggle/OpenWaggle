import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
export const TEST_TIMEOUT_MS = 30_000
export const SESSION_ID = 'session-attempt-1'
export const BINARY_BYTES = Buffer.from([0, 1, 2, 0, 255, 254, 0])
export const UNLIMITED_CHARS = 1_000_000
export const TOO_SMALL_CHARS = 20

const temporaryFolders: string[] = []

export async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout.trim()
}

export async function temporaryFolder() {
  const folder = await mkdtemp(path.join(tmpdir(), 'openwaggle-pw-git-'))
  temporaryFolders.push(folder)
  return folder
}

export async function createRepository() {
  const repository = await temporaryFolder()
  await git(repository, ['init', '--initial-branch=main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(repository, '.gitignore'), 'ignored.log\n')
  await writeFile(path.join(repository, 'seed.txt'), 'one\ntwo\nthree\n')
  await writeFile(path.join(repository, 'staged.txt'), 'a\nb\n')
  await writeFile(path.join(repository, 'blob.bin'), BINARY_BYTES)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Initial commit'])
  return repository
}

export async function head(repository: string) {
  return git(repository, ['rev-parse', 'HEAD'])
}

export async function dirtyRepository() {
  const repository = await createRepository()
  const baseCommit = await head(repository)
  // Committed after the base, staged, unstaged, untracked, binary and ignored changes.
  await writeFile(path.join(repository, 'committed.txt'), 'x\ny\n')
  await git(repository, ['add', 'committed.txt'])
  await git(repository, ['commit', '-m', 'Work'])
  await writeFile(path.join(repository, 'staged.txt'), 'a\nb\nc\nd\n')
  await git(repository, ['add', 'staged.txt'])
  await writeFile(path.join(repository, 'seed.txt'), 'one\nTWO\nthree\n')
  await writeFile(path.join(repository, 'untracked.txt'), 'u1\nu2\nu3\n')
  await writeFile(path.join(repository, 'blob.bin'), Buffer.from([9, 0, 9, 0]))
  await writeFile(path.join(repository, 'ignored.log'), 'noise\n'.repeat(10))
  return { repository, baseCommit }
}

/** Removes every folder the tests made; call it from `afterEach`. */
export async function removeTemporaryFolders() {
  await Promise.all(
    temporaryFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  )
}
