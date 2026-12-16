import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { temporaryVolumeIgnoresCase } from '../../../utils/__tests__/case-insensitive-volume-test-support'
import { resolveSafePackageFilePath } from '../package-relative-paths'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true })),
  )
})

describe('safe package file paths', () => {
  // Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
  // the package folder `Package` also `PACKAGE`.
  it.skipIf(!temporaryVolumeIgnoresCase())(
    'keeps a file inside the package when a link spells the package in another letter case',
    async () => {
      const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-package-case-')),
      )
      temporaryDirectories.push(directory)
      const packagePath = path.join(directory, 'Package')
      await fs.mkdir(path.join(packagePath, 'real-assets'), { recursive: true })
      await fs.writeFile(path.join(packagePath, 'real-assets', 'icon.svg'), '<svg/>')
      await fs.symlink(
        path.join(directory, 'PACKAGE', 'real-assets'),
        path.join(packagePath, 'assets'),
      )

      await expect(resolveSafePackageFilePath(packagePath, 'assets/icon.svg')).resolves.toBe(
        path.join(packagePath, 'real-assets', 'icon.svg'),
      )
    },
  )
})
