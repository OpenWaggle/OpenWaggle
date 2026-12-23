import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { describe, expect, it, vi } from 'vitest'
import { AutomationDesktopUiError } from '../../desktop-automation-policy'
import type { DesktopDialogsShape } from '../../ports/desktop-shell/dialogs'
import {
  chooseExtensionFolder,
  DEFAULT_FOLDER_DIALOG_TITLE,
  INVALID_FOLDER_REQUEST_MESSAGE,
} from '../extension-folder-dialog'

function dialogAnswering(answer: Awaited<ReturnType<DesktopDialogsShape['showOpenDialog']>>) {
  return vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => answer)
}

describe('an extension frame folder dialog', () => {
  it('opens a folder dialog that can make a folder, with the frame title and start folder', async () => {
    const showOpenDialog = dialogAnswering({ canceled: false, filePaths: ['/Users/me/Vault'] })

    await expect(
      chooseExtensionFolder(
        null,
        { title: 'Choose the vault', defaultPath: '/Users/me' },
        showOpenDialog,
      ),
    ).resolves.toBe('/Users/me/Vault')
    expect(showOpenDialog).toHaveBeenCalledWith(null, {
      title: 'Choose the vault',
      defaultPath: '/Users/me',
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  it('names the dialog itself when the frame gives no title', async () => {
    const showOpenDialog = dialogAnswering({ canceled: false, filePaths: ['/Users/me/Vault'] })

    await chooseExtensionFolder(null, {}, showOpenDialog)

    expect(showOpenDialog).toHaveBeenCalledWith(null, {
      title: DEFAULT_FOLDER_DIALOG_TITLE,
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  it('answers null when the person cancels', async () => {
    await expect(
      chooseExtensionFolder(null, {}, dialogAnswering({ canceled: true, filePaths: [] })),
    ).resolves.toBeNull()
  })

  it('answers null under automation, where the blocker refuses the native dialog', async () => {
    const blocked = vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => {
      throw new AutomationDesktopUiError('dialog.showOpenDialog')
    })

    await expect(chooseExtensionFolder(null, {}, blocked)).resolves.toBeNull()
    expect(blocked).toHaveBeenCalledOnce()
  })

  it('passes on any other dialog failure', async () => {
    const failing = vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => {
      throw new Error('No display')
    })

    await expect(chooseExtensionFolder(null, {}, failing)).rejects.toThrow('No display')
  })

  it('opens no dialog for a request it cannot read', async () => {
    const showOpenDialog = dialogAnswering({ canceled: true, filePaths: [] })
    const tooLong = 'x'.repeat(EXTENSION_FRAME_FOLDER_DIALOG.DEFAULT_PATH_MAX_LENGTH + 1)

    for (const request of [{ title: 42 }, { defaultPath: tooLong }, 'a folder', null]) {
      await expect(chooseExtensionFolder(null, request, showOpenDialog)).rejects.toThrow(
        INVALID_FOLDER_REQUEST_MESSAGE,
      )
    }
    expect(showOpenDialog).not.toHaveBeenCalled()
  })
})
