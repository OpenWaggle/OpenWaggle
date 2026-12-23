import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({
  chooseExtensionFolder: vi.fn<(request: unknown) => Promise<string | null>>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { createFrameFolderChooser, openFrameExternalUrl } from '../extension-frame-window-actions'

describe('an extension frame folder chooser', () => {
  beforeEach(() => {
    apiMock.chooseExtensionFolder.mockReset()
    apiMock.openExternal.mockReset()
  })

  it('asks the window for a folder with the frame title and start folder', async () => {
    apiMock.chooseExtensionFolder.mockResolvedValue('/Users/me/Vault')
    const choose = createFrameFolderChooser('Memory Notebook')

    await expect(choose({ title: 'Choose the vault', defaultPath: '/Users/me' })).resolves.toEqual({
      path: '/Users/me/Vault',
    })
    expect(apiMock.chooseExtensionFolder).toHaveBeenCalledWith({
      title: 'Memory Notebook: Choose the vault',
      defaultPath: '/Users/me',
    })
  })

  it('names the extension in the dialog title even when the frame gives none', async () => {
    apiMock.chooseExtensionFolder.mockResolvedValue(null)

    await createFrameFolderChooser('Memory Notebook')({})

    expect(apiMock.chooseExtensionFolder).toHaveBeenCalledWith({
      title: `Memory Notebook: ${EXTENSION_FRAME_FOLDER_DIALOG.DEFAULT_TITLE}`,
    })
  })

  it('answers null when the person cancels, and when automation blocks the dialog', async () => {
    // The main process answers null for both: the frame cannot tell them apart.
    apiMock.chooseExtensionFolder.mockResolvedValue(null)

    await expect(createFrameFolderChooser('Memory Notebook')({})).resolves.toBeNull()
  })

  it('opens no dialog for a request it cannot read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const choose = createFrameFolderChooser('Memory Notebook')

    await expect(choose({ title: 42 })).resolves.toBeNull()
    await expect(
      choose({ title: 'x'.repeat(EXTENSION_FRAME_FOLDER_DIALOG.TITLE_MAX_LENGTH + 1) }),
    ).resolves.toBeNull()
    await expect(choose('a folder')).resolves.toBeNull()

    expect(apiMock.chooseExtensionFolder).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('keeps one dialog open per window: another frame’s request answers null', async () => {
    let answer: (path: string | null) => void = () => undefined
    apiMock.chooseExtensionFolder.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    apiMock.chooseExtensionFolder.mockResolvedValueOnce('/Users/me/Later')
    const choose = createFrameFolderChooser('Memory Notebook')
    const otherFrame = createFrameFolderChooser('Other Extension')

    const first = choose({})
    await expect(choose({})).resolves.toBeNull()
    await expect(otherFrame({})).resolves.toBeNull()
    answer('/Users/me/First')

    await expect(first).resolves.toEqual({ path: '/Users/me/First' })
    await expect(otherFrame({})).resolves.toEqual({ path: '/Users/me/Later' })
    expect(apiMock.chooseExtensionFolder).toHaveBeenCalledTimes(2)
  })

  it('answers null when the dialog fails, and lets the frame ask again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    apiMock.chooseExtensionFolder.mockRejectedValueOnce(new Error('No window'))
    apiMock.chooseExtensionFolder.mockResolvedValueOnce('/Users/me/Vault')
    const choose = createFrameFolderChooser('Memory Notebook')

    await expect(choose({})).resolves.toBeNull()
    await expect(choose({})).resolves.toEqual({ path: '/Users/me/Vault' })
    warn.mockRestore()
  })
})

describe('an extension frame external link', () => {
  it('opens web links only', async () => {
    apiMock.openExternal.mockResolvedValue(undefined)

    await openFrameExternalUrl('https://example.com/a b')
    await openFrameExternalUrl('obsidian://open?vault=Work')
    await openFrameExternalUrl('not a url')

    expect(apiMock.openExternal).toHaveBeenCalledOnce()
    expect(apiMock.openExternal).toHaveBeenCalledWith('https://example.com/a%20b')
  })
})
