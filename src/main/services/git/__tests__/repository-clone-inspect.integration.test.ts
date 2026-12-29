import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { afterEach, describe, expect, it } from 'vitest'
import { git } from '../../../application/__tests__/change-request-work-on.test-support'
import { inspectCloneDestination } from '../repository-clone-inspect'

const tempDirs: string[] = []

async function makeTempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-repo-inspect-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

describe('inspectCloneDestination against real Git repositories', () => {
  it('classifies ready, existing-clone, primary-remote-only forks, files and non-repo folders', async () => {
    const parent = await makeTempDir()

    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'widgets',
        repository: REPO,
      }),
    ).toEqual({ status: 'ready', fullPath: path.join(parent, 'widgets') })

    // Existing clone whose primary remote (`origin`) matches -> existing-clone.
    const existing = path.join(parent, 'existing')
    await mkdir(existing)
    await git(existing, ['init'])
    await git(existing, ['remote', 'add', 'origin', 'https://github.com/Acme/Widgets.git'])
    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'existing',
        repository: REPO,
      }),
    ).toEqual({ status: 'existing-clone', fullPath: existing })

    // Fork clone whose `origin` is a fork and `upstream` is the target repo -> occupied (primary remote only).
    const fork = path.join(parent, 'fork-clone')
    await mkdir(fork)
    await git(fork, ['init'])
    await git(fork, ['remote', 'add', 'origin', 'https://github.com/mona/widgets.git'])
    await git(fork, ['remote', 'add', 'upstream', 'https://github.com/acme/widgets.git'])
    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'fork-clone',
        repository: REPO,
      }),
    ).toMatchObject({ status: 'occupied', fullPath: fork })

    // Single non-origin remote pointing to the target repo -> existing-clone.
    const singleRemote = path.join(parent, 'single-remote')
    await mkdir(singleRemote)
    await git(singleRemote, ['init'])
    await git(singleRemote, ['remote', 'add', 'upstream', 'https://github.com/acme/widgets.git'])
    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'single-remote',
        repository: REPO,
      }),
    ).toEqual({ status: 'existing-clone', fullPath: singleRemote })

    // Subfolder inside a matching clone -> occupied (not its own clone toplevel).
    const nested = path.join(existing, 'sub')
    await mkdir(nested)
    expect(
      await inspectCloneDestination({
        parentDirectory: existing,
        folderName: 'sub',
        repository: REPO,
      }),
    ).toMatchObject({ status: 'occupied', fullPath: nested })

    // Regular file -> occupied.
    const filePath = path.join(parent, 'not-a-dir')
    await writeFile(filePath, 'hello')
    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'not-a-dir',
        repository: REPO,
      }),
    ).toMatchObject({ status: 'occupied', fullPath: filePath })

    // Missing parent -> invalid.
    expect(
      await inspectCloneDestination({
        parentDirectory: path.join(parent, 'missing-parent'),
        folderName: 'widgets',
        repository: REPO,
      }),
    ).toMatchObject({ status: 'invalid', reason: 'Parent folder does not exist.' })
  })
})
