import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  canonicalProject,
  harness,
  invoke,
  PROJECT_PATH,
  SENDER,
} from './workspace-files-handler.test-harness'

describe('workspace file editor, reveal and watch handlers of the window', () => {
  it('lists supported editors without requiring a workspace path', async () => {
    await expect(invoke('workspace-files:list-external-editors')).resolves.toEqual([
      { id: 'vscode', label: 'Visual Studio Code' },
      { id: 'zed', label: 'Zed' },
    ])
  })

  it('opens a file in the chosen editor at its position', async () => {
    await invoke('workspace-files:open-external', {
      projectPath: PROJECT_PATH,
      path: 'src/example.ts',
      editor: 'vscode',
      line: 14,
      column: 3,
    })

    expect(harness.calls).toEqual([
      [
        'openFile',
        {
          projectPath: canonicalProject,
          path: 'src/example.ts',
          editor: 'vscode',
          line: 14,
          column: 3,
        },
      ],
    ])
  })

  it('opens a validated absolute file without requiring project authorization', async () => {
    const input = {
      path: '/Users/tester/.config/tool/settings.ts',
      editor: 'cursor',
      line: 8,
      column: 2,
    }

    await invoke('workspace-files:open-absolute-external', input)

    expect(harness.calls).toEqual([['openAbsoluteFile', input]])
  })

  it('reveals an entry of the canonical project', async () => {
    await invoke('workspace-files:reveal-entry', PROJECT_PATH, 'src/a.ts')

    expect(harness.calls).toEqual([
      ['revealEntry', { projectPath: canonicalProject, path: 'src/a.ts' }],
    ])
  })

  it.each<[string, unknown[]]>([
    ['open-external', [{ projectPath: PROJECT_PATH, path: 'a.ts', editor: 'vscode', line: 0 }]],
    ['open-external', [{ projectPath: PROJECT_PATH, path: 'a.ts', editor: 'not-a-real-editor' }]],
    ['open-absolute-external', [{ path: '/tmp/a.ts', editor: 'vscode', column: -1 }]],
    ['reveal-entry', [PROJECT_PATH, '']],
  ])('refuses a malformed %s request before touching the workspace', async (channel, args) => {
    await expect(invoke(`workspace-files:${channel}`, ...args)).rejects.toThrow()
    expect(harness.calls).toEqual([])
  })

  it('opens a file in an owner-approved root that is absent from the GUI database', async () => {
    const ownerRoot = await fs.realpath(path.dirname(PROJECT_PATH))
    harness.hostAuthorization = { handled: true, result: ownerRoot }

    await invoke('workspace-files:reveal-entry', ownerRoot, 'src/main.ts')

    expect(harness.calls).toEqual([
      ['revealEntry', { projectPath: ownerRoot, path: 'src/main.ts' }],
    ])
  })

  it('does not open a stale local root when the owner denies access', async () => {
    harness.hostDenies = true

    await expect(invoke('workspace-files:reveal-entry', PROJECT_PATH, 'a.ts')).rejects.toThrow(
      'Host denied access',
    )
    expect(harness.calls).toEqual([])
  })

  it('refuses to open a file in an unregistered project root', async () => {
    await expect(
      invoke('workspace-files:open-external', {
        projectPath: path.dirname(PROJECT_PATH),
        path: 'a.ts',
        editor: 'vscode',
      }),
    ).rejects.toThrow('Project path is not authorized')
    expect(harness.calls).toEqual([])
  })

  it('watches and unwatches a folder for the calling window through the watch relay', async () => {
    await expect(invoke('workspace-files:watch', PROJECT_PATH)).resolves.toBe(
      `${PROJECT_PATH}/canonical`,
    )
    await invoke('workspace-files:unwatch', PROJECT_PATH)

    expect(harness.watched).toEqual([[SENDER, PROJECT_PATH]])
    expect(harness.unwatched).toEqual([[SENDER.id, PROJECT_PATH]])
  })
})
