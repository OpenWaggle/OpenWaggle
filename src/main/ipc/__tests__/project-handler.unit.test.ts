import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  typedHandleMock,
  showOpenDialogMock,
  showMessageBoxMock,
  fromWebContentsMock,
  invokeHostMock,
} = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
  showOpenDialogMock: vi.fn(),
  showMessageBoxMock: vi.fn(),
  fromWebContentsMock: vi.fn(),
  invokeHostMock: vi.fn(),
}))

vi.mock('../../desktop-shell/desktop-windows', () => ({
  desktopWindows: { fromSurface: fromWebContentsMock },
}))
vi.mock('../../desktop-shell/dialogs', () => ({
  desktopDialogs: { showOpenDialog: showOpenDialogMock, showMessageBox: showMessageBoxMock },
}))

vi.mock('../typed-ipc', async () => {
  const { withLegacyHostOperation } = await import('./legacy-host-operations')
  class RelayedHostResult {
    readonly value: unknown

    constructor(value: unknown) {
      this.value = value
    }
  }
  return {
    hostHandle: withLegacyHostOperation(typedHandleMock),
    relayingHandle: typedHandleMock,
    RelayedHostResult,
    typedHandle: typedHandleMock,
  }
})
// The folder dialog stays in the window; the Session Host resolves the picked path (ADR 0079).
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: invokeHostMock,
}))

import { SessionId } from '@shared/types/brand'
import type { HostUiRevision35Channel } from '@shared/types/host-ui-machine-channels/revision-35'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { dispatch } from '../../application/__tests__/host-ui-config-dispatch.test-support'
import { registerMainWindow, registerPopOutWindow } from '../../app-windows'
import { requestOpenProject } from '../../open-project-requests'
import { requestOpenSessionLink } from '../../session-link-requests'
import { registerProjectHandlers } from '../project-handler'
import { RelayedHostResult } from '../typed-ipc'

/**
 * The Session Host answering in this process, as an attached GUI's Host would: the picked path GUI
 * main sends goes through the Host's request decoding and operation.
 */
async function answerFromHost(channel: HostUiRevision35Channel, args: readonly unknown[]) {
  if (channel !== 'project:canonicalize-path') throw new Error(`Unexpected ${channel}`)
  return { handled: true, result: await dispatch(channel, args) }
}

function getRegisteredHandler(name: string) {
  const call = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) => candidate[0] === name && typeof candidate[1] === 'function',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return async (...args: unknown[]) => {
    const result: unknown = await Effect.runPromise(handler(...args))
    return result instanceof RelayedHostResult ? result.value : result
  }
}

describe('registerProjectHandlers', () => {
  let projectPath: string | undefined

  beforeEach(() => {
    typedHandleMock.mockReset()
    showOpenDialogMock.mockReset()
    showMessageBoxMock.mockReset()
    fromWebContentsMock.mockReset()
    invokeHostMock.mockReset().mockImplementation(answerFromHost)
  })

  afterEach(async () => {
    if (projectPath) await fs.rm(projectPath, { recursive: true, force: true })
    projectPath = undefined
  })

  it('surfaces an invalid project file for permission-sensitive settings reads', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-project-ipc-'))
    await fs.mkdir(path.join(projectPath, '.openwaggle'))
    await fs.writeFile(path.join(projectPath, '.openwaggle', 'settings.json'), '{ invalid json')
    registerProjectHandlers()

    const preferences = getRegisteredHandler('project-config:get-preferences')
    const grants = getRegisteredHandler('authorization-grants:list')
    await expect(preferences?.({}, projectPath)).rejects.toThrow()
    await expect(grants?.({}, projectPath)).rejects.toThrow()
  })

  it('hands the renderer a command-line project request exactly once', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-project-request-'))
    registerProjectHandlers()
    const take = getRegisteredHandler('project:take-open-request')

    await requestOpenProject(projectPath)

    await expect(take?.({})).resolves.toBe(await fs.realpath(projectPath))
    await expect(take?.({})).resolves.toBeNull()
  })

  it('hands the renderer an opened Session link exactly once', async () => {
    registerProjectHandlers()
    const take = getRegisteredHandler('app:take-open-session-link-request')

    requestOpenSessionLink('openwaggle://sessions/session-1')

    await expect(take?.({})).resolves.toBe('session-1')
    await expect(take?.({})).resolves.toBeNull()
  })

  it('attaches the folder dialog to the requesting window when available', async () => {
    const browserWindow = { id: 7 }
    const sender = { id: 3 }
    fromWebContentsMock.mockReturnValue(browserWindow)
    showOpenDialogMock.mockResolvedValue({
      canceled: false,
      filePaths: ['/tmp/project'],
    })

    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')
    expect(handler).toBeDefined()

    const result = await handler?.({ sender })

    expect(fromWebContentsMock).toHaveBeenCalledWith(sender)
    expect(showOpenDialogMock).toHaveBeenCalledWith(browserWindow, {
      properties: ['openDirectory'],
      title: 'Select Project Folder',
    })
    expect(result).toBe('/tmp/project')
  })

  it('falls back to an app-level dialog when no owner window exists', async () => {
    const sender = { id: 5 }
    fromWebContentsMock.mockReturnValue(null)
    showOpenDialogMock.mockResolvedValue({
      canceled: false,
      filePaths: ['/tmp/project'],
    })

    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')
    expect(handler).toBeDefined()

    const result = await handler?.({ sender })

    expect(fromWebContentsMock).toHaveBeenCalledWith(sender)
    expect(showOpenDialogMock).toHaveBeenCalledWith(null, {
      properties: ['openDirectory'],
      title: 'Select Project Folder',
    })
    expect(result).toBe('/tmp/project')
  })

  it('has the Session Host canonicalize the picked folder through symlinks', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pick-'))
    const realDir = path.join(parent, 'real')
    const aliasPath = path.join(parent, 'alias')
    await fs.mkdir(realDir)
    await fs.symlink(realDir, aliasPath)
    fromWebContentsMock.mockReturnValue(null)
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: [aliasPath] })

    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')
    const result = await handler?.({ sender: { id: 11 } })

    expect(result).toBe(await fs.realpath(realDir))
    expect(invokeHostMock).toHaveBeenCalledWith('project:canonicalize-path', [aliasPath])
    await fs.rm(parent, { recursive: true, force: true })
  })

  it('refuses a canonical path from the Session Host that is not a string', async () => {
    invokeHostMock.mockResolvedValue({ handled: true, result: { path: '/tmp/project' } })
    fromWebContentsMock.mockReturnValue(null)
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ['/tmp/project'] })
    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')

    await expect(handler?.({ sender: { id: 13 } })).rejects.toThrow('invalid project path')
  })

  it('never resolves the picked folder itself when no Session Host answers (A-F5)', async () => {
    invokeHostMock.mockResolvedValue({ handled: false })
    fromWebContentsMock.mockReturnValue(null)
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ['/tmp/project'] })
    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')

    await expect(handler?.({ sender: { id: 12 } })).rejects.toThrow('not attached')
  })

  it('returns null when the dialog is cancelled', async () => {
    const sender = { id: 9 }
    fromWebContentsMock.mockReturnValue(null)
    showOpenDialogMock.mockResolvedValue({
      canceled: true,
      filePaths: [],
    })

    registerProjectHandlers()

    const handler = getRegisteredHandler('project:select-folder')
    expect(handler).toBeDefined()

    const result = await handler?.({ sender })

    expect(result).toBeNull()
  })

  // A confirm with no window runs a modal loop on macOS that holds the main process until it is
  // answered, and the Session Host's desktop lease lapsed under it: a delete confirmed after 15 s
  // failed. On its window it is a sheet, which does not hold the process.
  it.each([
    { asker: 'the main window', owner: 'main' },
    { asker: 'the pop-out', owner: 'pop-out' },
    { asker: 'a page with no window', owner: null },
  ] as const)('asks on the window of $asker', async ({ owner }) => {
    const main = fakeDesktopWindow()
    const popOut = fakeDesktopWindow()
    const windowless = fakeDesktopWindow()
    registerMainWindow(main.window)
    registerPopOutWindow(popOut.window, SessionId('session-1'))
    fromWebContentsMock.mockImplementation(
      (surface: unknown) =>
        [main.window, popOut.window].find((window) => window.webContents === surface) ?? null,
    )
    showMessageBoxMock.mockResolvedValue({ response: 1, checkboxChecked: false })
    registerProjectHandlers()
    const asking = owner === 'main' ? main : owner === 'pop-out' ? popOut : windowless

    const confirmed = await getRegisteredHandler('dialog:confirm')?.(
      { sender: asking.window.webContents },
      'Delete this session?',
      'This cannot be undone.',
    )

    expect(confirmed).toBe(true)
    expect(showMessageBoxMock).toHaveBeenCalledWith(
      owner === null ? null : asking.window,
      expect.objectContaining({
        message: 'Delete this session?',
        detail: 'This cannot be undone.',
      }),
    )
  })
})
