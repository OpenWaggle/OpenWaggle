import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readActionWorkspaceIdentity } from '../action-manifest-file'
import { readPreparationWorkspaceIdentity } from '../preparation-workspace-generation'
import { readTaskSource, resolveActionPath } from '../task-source-files'

// Effect's realPath keeps the case it was given on a case-insensitive volume, where Node's native
// realpath answered the stored case; these paths read the stored case (realPathAsStored).
const caseInsensitive =
  process.platform === 'darwin' && existsSync(tmpdir().toUpperCase()) && existsSync(tmpdir())

// Runs on macOS, whose default volumes are case-insensitive; elsewhere names keep their case.
describe.skipIf(!caseInsensitive)('Project action paths on a case-insensitive volume', () => {
  let root = ''
  let workspace = ''
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'openwaggle-action-case-')))
    workspace = join(root, 'Project')
    await mkdir(join(workspace, 'Packages', 'App'), { recursive: true })
    await writeFile(join(workspace, 'package.json'), '{}')
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('resolves a path spelled in another case to the case the volume stores', async () => {
    await expect(resolveActionPath(join(root, 'PROJECT'), 'packages/app')).resolves.toBe(
      join(workspace, 'Packages', 'App'),
    )
  })

  it('keeps a link inside the workspace whose target is spelled in another case', async () => {
    await symlink(join(root, 'PROJECT', 'PACKAGES'), join(workspace, 'linked'), 'dir')
    await expect(resolveActionPath(workspace, 'linked/app')).resolves.toBe(
      join(workspace, 'Packages', 'App'),
    )
    await expect(readTaskSource(join(root, 'project'), 'package.json')).resolves.toBe('{}')
  })

  it('records a folder only at its stored spelling, and finds it from any spelling', async () => {
    const identity = await readActionWorkspaceIdentity(workspace)
    expect(identity).not.toBeNull()
    await expect(readActionWorkspaceIdentity(join(root, 'project'))).resolves.toBeNull()
    await expect(readPreparationWorkspaceIdentity(join(root, 'PROJECT'))).resolves.toEqual(identity)
  })
})
