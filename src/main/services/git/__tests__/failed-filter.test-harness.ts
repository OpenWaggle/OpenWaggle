import { mkdir, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

/** A modification time well before any index write, so no file is racily clean. */
const PAST = new Date('2020-01-01T00:00:00Z')

export function counts(files: readonly { path: string; additions: number; deletions: number }[]) {
  return files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`)
}

/** Writes `content` to `file` with a modification time Git trusts. */
export async function writePast(repository: string, file: string, content: string) {
  await mkdir(path.dirname(path.join(repository, file)), { recursive: true })
  await writeFile(path.join(repository, file), content)
  await utimes(path.join(repository, file), PAST, PAST)
}

/** A repository with `files` committed under `*.bin filter=broken`, the filter still working. */
export async function repositoryWithFilterFiles(files: Readonly<Record<string, string>>) {
  const { repository } = await createRepositoryWithWorktree()
  await writePast(repository, '.gitattributes', '*.bin filter=broken\n')
  for (const [file, content] of Object.entries(files)) await writePast(repository, file, content)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Filter files'])
  return repository
}

/** The filter now fails, and Git requires it. */
export async function breakFilter(repository: string) {
  await git(repository, ['config', 'filter.broken.clean', 'false'])
  await git(repository, ['config', 'filter.broken.required', 'true'])
}

/** The tree and Status list the same paths with the same counts, and the same totals. */
export async function treeAgreeingWithStatus(repository: string) {
  const diff = await getGitDiff(repository)
  if (!diff.ok) throw new Error(diff.message)
  const status = await getGitStatus(repository).then(repositoryStatus)
  const sum = (key: 'additions' | 'deletions') =>
    diff.files.reduce((total, file) => total + file[key], 0)
  expect(counts(status.changedFiles)).toEqual(counts(diff.files))
  expect([status.additions, status.deletions]).toEqual([sum('additions'), sum('deletions')])
  const omitted = (file: string) => diff.files.find((row) => row.path === file)?.omitted ?? null
  return { diff, omitted }
}
