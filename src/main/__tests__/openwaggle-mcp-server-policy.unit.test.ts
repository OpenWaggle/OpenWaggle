import { mkdir, mkdtemp, realpath, rename, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertProjectAllowed,
  canonicalizeExistingProjectPath,
} from '../openwaggle-mcp-workspace-policy'

let temporaryRoot = ''

function options(workspaceRoots: readonly string[]) {
  return {
    workspaceRoots,
    sessionIds: new Set<string>(),
  }
}

beforeEach(async () => {
  temporaryRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-mcp-policy-'))
})

afterEach(async () => {
  await rm(temporaryRoot, { recursive: true, force: true })
})

describe('hosted MCP workspace policy', () => {
  it('rejects an existing symlink that escapes a granted workspace', async () => {
    const workspace = path.join(temporaryRoot, 'workspace')
    const outside = path.join(temporaryRoot, 'outside')
    await Promise.all([mkdir(workspace), mkdir(outside)])
    const link = path.join(workspace, 'escape')
    await symlink(outside, link)
    const grantedRoot = await realpath(workspace)

    await expect(assertProjectAllowed(options([grantedRoot]), link)).rejects.toThrow(
      'outside this server profile',
    )
  })

  it('rejects nonexistent final segments after checking their canonical parent', async () => {
    const workspace = path.join(temporaryRoot, 'workspace')
    const outside = path.join(temporaryRoot, 'outside')
    await Promise.all([mkdir(workspace), mkdir(outside)])
    const link = path.join(workspace, 'escape')
    await symlink(outside, link)
    const grantedRoot = await realpath(workspace)

    await expect(
      assertProjectAllowed(options([grantedRoot]), path.join(link, 'new-project')),
    ).rejects.toThrow('outside this server profile')
    await expect(
      assertProjectAllowed(options([grantedRoot]), path.join(workspace, 'new-project')),
    ).rejects.toThrow(
      `Project ${JSON.stringify(path.join(await realpath(workspace), 'new-project'))} does not exist`,
    )
  })

  it('rejects a dangling symlink used as the final project segment', async () => {
    const workspace = path.join(temporaryRoot, 'workspace')
    await mkdir(workspace)
    const link = path.join(workspace, 'dangling')
    await symlink(path.join(temporaryRoot, 'missing-outside'), link)
    const grantedRoot = await realpath(workspace)

    await expect(assertProjectAllowed(options([grantedRoot]), link)).rejects.toThrow(
      'unresolved symbolic link',
    )
  })

  it('rejects a workspace grant that is replaced by a symlink after startup', async () => {
    if (process.platform === 'win32') return
    const workspace = path.join(temporaryRoot, 'workspace')
    const displaced = path.join(temporaryRoot, 'workspace-original')
    const outside = path.join(temporaryRoot, 'outside')
    await Promise.all([mkdir(workspace), mkdir(outside)])
    const grantedRoot = await realpath(workspace)
    await rename(workspace, displaced)
    await symlink(outside, workspace)

    await expect(assertProjectAllowed(options([grantedRoot]), outside)).rejects.toThrow(
      'Workspace grant changed after this server started',
    )
  })

  it('names a project in the letter case the file system stores', async () => {
    const workspace = path.join(temporaryRoot, 'Workspace')
    await mkdir(workspace)
    const typed = path.join(temporaryRoot, 'workspace')
    // Only a case-insensitive volume (macOS by default) finds the folder under another case.
    const caseInsensitive = await stat(typed).then(
      () => true,
      () => false,
    )
    if (!caseInsensitive) return

    await expect(canonicalizeExistingProjectPath(typed)).resolves.toBe(await realpath(workspace))
  })
})
