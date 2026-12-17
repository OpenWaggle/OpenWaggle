import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveGitWorktreeScope } from '../../../services/git/mutation-lock-scope'
import {
  otherCaseOf,
  temporaryVolumeIgnoresCase,
} from '../../../utils/__tests__/case-insensitive-volume-test-support'
import { realPathOf } from '../platform-files'
import { isSameFolder } from '../worktree-failures'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  )
})

async function storedFolder() {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'openwaggle-git-case-')))
  temporaryDirectories.push(directory)
  const folder = path.join(directory, 'checkout')
  await mkdir(path.join(folder, '.git'), { recursive: true })
  await mkdir(path.join(folder, 'packages'))
  return folder
}

// Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
// the folder `checkout` also `CHECKOUT`, a spelling Git never prints.
describe.skipIf(!temporaryVolumeIgnoresCase())("Git's real paths in another letter case", () => {
  it('answers the letter case the volume stores', async () => {
    const folder = await storedFolder()

    await expect(realPathOf(otherCaseOf(folder))).resolves.toBe(folder)
  })

  it('tells one folder typed two ways is the same folder', async () => {
    const folder = await storedFolder()

    await expect(isSameFolder(folder, otherCaseOf(folder))).resolves.toBe(true)
  })

  it('keys the mutation lock of a checkout typed two ways once', async () => {
    const folder = await storedFolder()

    await expect(resolveGitWorktreeScope(path.join(otherCaseOf(folder), 'packages'))).resolves.toBe(
      folder,
    )
  })
})
