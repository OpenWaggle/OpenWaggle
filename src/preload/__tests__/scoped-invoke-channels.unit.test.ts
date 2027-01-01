import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  webUtils: { getPathForFile: vi.fn(() => '/mock/path') },
}))

import { ipcRenderer } from 'electron'
import { api } from '../api'

/**
 * `scopedInvoke` builds each channel from a prefix and a suffix at run time, and the types do not
 * catch two channels of the same signature swapped: one method per prefix pins the full string.
 */
describe('scoped preload channels', () => {
  it.each([
    ['cancelAgent', 'agent:cancel'],
    ['openLogsDir', 'app:open-logs-dir'],
    ['startOAuth', 'auth:start-oauth'],
    ['listExtensionPackages', 'extensions:list-packages'],
    ['collectDiagnostics', 'feedback:collect-diagnostics'],
    ['getGitStatus', 'git:status'],
    ['listSessionResourcePage', 'sessions:resources:page'],
    ['listSessionCatalogPage', 'sessions:list-page'],
    ['listSyntaxThemes', 'syntax-themes:list'],
    ['openTerminal', 'terminal:open'],
    ['checkForUpdates', 'updater:check'],
    ['searchWorkspaceContent', 'workspace-files:search-content'],
    ['getMcpConfiguration', 'mcp:get-configuration'],
    ['listMemoryNotes', 'memory:list-notes'],
    ['listAgentDefinitionDisplay', 'agent-definitions:list-display'],
    ['chooseExtensionFolder', 'extensions:choose-folder'],
    ['getSourceControlHosts', 'source-control:hosts'],
  ] as const)(
    '%s invokes the full channel %s its scoped prefix builds',
    async (method, channel) => {
      vi.mocked(ipcRenderer.invoke).mockResolvedValueOnce(undefined)
      await Reflect.apply(api[method], api, [])
      expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(channel)
    },
  )
})
