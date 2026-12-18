import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { danglingMcpFileLinkOf, mcpFileWriteTargetOf } from '../mcp-file-links'
import { runPlatformEffect } from '../../../../platform/platform-services'

let root = ''

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-mcp-file-links-')))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

// macOS and Linux: creating symbolic links on Windows needs a privilege CI runners lack.
describe.skipIf(process.platform === 'win32')('MCP files reached through links', () => {
  it('writes through a link to the file it points to, also before that file exists', async () => {
    const dotfiles = path.join(root, 'dotfiles')
    await fs.mkdir(dotfiles)
    const link = path.join(root, 'mcp.json')
    await fs.symlink(path.join(dotfiles, 'mcp.json'), link)

    await expect(runPlatformEffect(mcpFileWriteTargetOf(link))).resolves.toBe(
      path.join(dotfiles, 'mcp.json'),
    )
    await fs.writeFile(path.join(dotfiles, 'mcp.json'), '{}')
    await expect(runPlatformEffect(mcpFileWriteTargetOf(link))).resolves.toBe(
      path.join(dotfiles, 'mcp.json'),
    )
    const plain = path.join(root, 'plain.json')
    await expect(runPlatformEffect(mcpFileWriteTargetOf(plain))).resolves.toBe(plain)
  })

  it('names a link whose target is missing, for the file or a folder above it', async () => {
    const fileLink = path.join(root, 'mcp.json')
    await fs.symlink(path.join(root, 'gone', 'mcp.json'), fileLink)
    const folderLink = path.join(root, '.openwaggle')
    await fs.symlink(path.join(root, 'unmounted'), folderLink)

    await expect(runPlatformEffect(danglingMcpFileLinkOf(fileLink))).resolves.toBe(
      'links to a missing file',
    )
    await expect(
      runPlatformEffect(danglingMcpFileLinkOf(path.join(folderLink, 'mcp.json'))),
    ).resolves.toBe(`${folderLink} links to a missing folder`)
    await expect(
      runPlatformEffect(danglingMcpFileLinkOf(path.join(root, 'nothing', 'mcp.json'))),
    ).resolves.toBeUndefined()
  })
})
