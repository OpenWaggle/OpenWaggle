/**
 * The Pi Session-tree preferences the Session Host keeps in Pi's `settings.json` (ADR 0079),
 * driven through `dispatchHostUiRequest` against real files.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { dispatch, piAgentDirectory, realProject } from './host-ui-config-dispatch.test-support'

describe("Pi Session-tree preferences in the Session Host's settings.json", () => {
  it('writes and reads the tree filter mode of a project', async () => {
    const projectPath = await realProject('host-config-tree-')

    await dispatch('pi-settings:set-tree-filter-mode', ['labeled-only', projectPath])

    await expect(dispatch('pi-settings:get-tree-filter-mode', [projectPath])).resolves.toBe(
      'labeled-only',
    )
  })

  it("reads the Host user's global Pi settings", async () => {
    await fs.mkdir(piAgentDirectory(), { recursive: true })
    await fs.writeFile(
      path.join(piAgentDirectory(), 'settings.json'),
      JSON.stringify({ treeFilterMode: 'no-tools', branchSummary: { skipPrompt: true } }),
    )

    await expect(dispatch('pi-settings:get-tree-filter-mode', [null])).resolves.toBe('no-tools')
    await expect(dispatch('pi-settings:get-branch-summary-skip-prompt', [])).resolves.toBe(true)
  })

  it("keeps a Chat's preferences in the global settings, whatever folder the Host runs in", async () => {
    const hostFolder = await realProject('host-config-tree-cwd-')
    const hostFolderSettings = path.join(hostFolder, '.pi', 'settings.json')
    await fs.mkdir(path.dirname(hostFolderSettings), { recursive: true })
    await fs.writeFile(hostFolderSettings, JSON.stringify({ treeFilterMode: 'all' }))
    await fs.mkdir(piAgentDirectory(), { recursive: true })
    await fs.writeFile(
      path.join(piAgentDirectory(), 'settings.json'),
      JSON.stringify({ treeFilterMode: 'no-tools' }),
    )
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(hostFolder)

    try {
      await expect(dispatch('pi-settings:get-tree-filter-mode', [null])).resolves.toBe('no-tools')
      await dispatch('pi-settings:set-tree-filter-mode', ['user-only'])
    } finally {
      cwd.mockRestore()
    }

    await expect(dispatch('pi-settings:get-tree-filter-mode', [])).resolves.toBe('user-only')
    expect(JSON.parse(await fs.readFile(hostFolderSettings, 'utf8'))).toEqual({
      treeFilterMode: 'all',
    })
  })

  it('refuses an unknown mode and a relative project path', async () => {
    await expect(dispatch('pi-settings:set-tree-filter-mode', ['bad-mode'])).rejects.toThrow(
      'Invalid tree filter mode',
    )
    await expect(dispatch('pi-settings:get-tree-filter-mode', ['relative/path'])).rejects.toThrow(
      'Project path must be absolute.',
    )
  })
})
