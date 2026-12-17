import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveExistingWorkspaceFile, resolveWorkspaceProjectRoot } from '../workspace-file-paths'

describe('workspace project roots', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-workspace-roots-')),
    )
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // A resolved root is kept between operations; it must not outlive the directory it named.
  // Runs off Windows, where creating a directory symlink needs Developer Mode or elevation.
  it.runIf(process.platform !== 'win32')(
    'follows a project path that now names another directory',
    async () => {
      const first = path.join(temporaryRoot, 'first')
      const second = path.join(temporaryRoot, 'second')
      const projectPath = path.join(temporaryRoot, 'project')
      await Promise.all([fs.mkdir(first), fs.mkdir(second)])
      await fs.symlink(first, projectPath, 'dir')

      await expect(resolveWorkspaceProjectRoot(projectPath)).resolves.toBe(first)
      await fs.rm(projectPath)
      await fs.symlink(second, projectPath, 'dir')

      await expect(resolveWorkspaceProjectRoot(projectPath)).resolves.toBe(second)
    },
  )

  // FileSystem.realPath keeps the case a link's target spells; macOS volumes ignore case, so a
  // link into the project spelled in another case is still inside it. Runs on macOS only.
  it.runIf(process.platform === 'darwin')(
    'keeps an entry linked through a differently cased project path inside the project',
    async () => {
      const projectPath = path.join(temporaryRoot, 'Project')
      await fs.mkdir(path.join(projectPath, 'src'), { recursive: true })
      await fs.writeFile(path.join(projectPath, 'src', 'a.ts'), 'export {}\n')
      await fs.symlink(path.join(temporaryRoot, 'PROJECT', 'src'), path.join(projectPath, 'link'))

      const resolved = await resolveExistingWorkspaceFile({ projectPath, path: 'link/a.ts' })

      expect(resolved.realFilePath).toBe(path.join(projectPath, 'src', 'a.ts'))
    },
  )
})
