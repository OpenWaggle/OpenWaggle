import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { describe, expect, it, vi } from 'vitest'
import { AutomationDesktopUiError } from '../../desktop-automation-policy'
import type { DesktopDialogsShape } from '../../ports/desktop-shell/dialogs'
import { chooseExtensionFolder, INVALID_FOLDER_REQUEST_MESSAGE } from '../extension-folder-dialog'

const TITLE = 'Memory Notebook (memory-notebook): Choose the vault'

function dialogAnswering(answer: Awaited<ReturnType<DesktopDialogsShape['showOpenDialog']>>) {
  return vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => answer)
}

describe('an extension frame folder dialog', () => {
  it('opens a folder dialog that can make a folder, with the title and start folder', async () => {
    const showOpenDialog = dialogAnswering({ canceled: false, filePaths: ['/Users/me/Vault'] })

    await expect(
      chooseExtensionFolder(null, { title: TITLE, defaultPath: '/Users/me' }, showOpenDialog),
    ).resolves.toBe('/Users/me/Vault')
    expect(showOpenDialog).toHaveBeenCalledWith(null, {
      title: TITLE,
      // A macOS sheet may not show the title.
      message: TITLE,
      defaultPath: '/Users/me',
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  // Review round 2, P3-3.
  it('puts the title on one line, whatever the frame or the manifest name holds', async () => {
    const showOpenDialog = dialogAnswering({ canceled: true, filePaths: [] })

    await chooseExtensionFolder(
      null,
      { title: 'Memory\nNotebook (memory-notebook): Choose\r\n\tthe\u2028vault\u0007' },
      showOpenDialog,
    )

    expect(showOpenDialog).toHaveBeenCalledWith(null, {
      title: TITLE,
      message: TITLE,
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  // Review round 3: the longest title the window can build must not be refused.
  it('shows the longest title a window builds: a name, an ID and a title at their limits', async () => {
    const showOpenDialog = dialogAnswering({ canceled: false, filePaths: ['/Users/me/Vault'] })
    const name = 'N'.repeat(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)
    const id = 'i'.repeat(OPENWAGGLE_EXTENSION.LIMITS.ID_MAX_LENGTH)
    const frameTitle = 't'.repeat(EXTENSION_FRAME_FOLDER_DIALOG.TITLE_MAX_LENGTH)
    const title = `${name} (${id}): ${frameTitle}`

    expect(title).toHaveLength(EXTENSION_FRAME_FOLDER_DIALOG.WINDOW_TITLE_MAX_LENGTH)
    await expect(chooseExtensionFolder(null, { title }, showOpenDialog)).resolves.toBe(
      '/Users/me/Vault',
    )
    await expect(
      chooseExtensionFolder(null, { title: `${title}x` }, showOpenDialog),
    ).rejects.toThrow(INVALID_FOLDER_REQUEST_MESSAGE)
  })

  it('answers null when the person cancels', async () => {
    await expect(
      chooseExtensionFolder(
        null,
        { title: TITLE },
        dialogAnswering({ canceled: true, filePaths: [] }),
      ),
    ).resolves.toBeNull()
  })

  it('answers null under automation, where the blocker refuses the native dialog', async () => {
    const blocked = vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => {
      throw new AutomationDesktopUiError('dialog.showOpenDialog')
    })

    await expect(chooseExtensionFolder(null, { title: TITLE }, blocked)).resolves.toBeNull()
    expect(blocked).toHaveBeenCalledOnce()
  })

  it('passes on any other dialog failure', async () => {
    const failing = vi.fn<DesktopDialogsShape['showOpenDialog']>(async () => {
      throw new Error('No display')
    })

    await expect(chooseExtensionFolder(null, { title: TITLE }, failing)).rejects.toThrow(
      'No display',
    )
  })

  it('opens no dialog for a request it cannot read', async () => {
    const showOpenDialog = dialogAnswering({ canceled: true, filePaths: [] })
    const tooLong = 'x'.repeat(EXTENSION_FRAME_FOLDER_DIALOG.DEFAULT_PATH_MAX_LENGTH + 1)

    for (const request of [
      {},
      { title: 42 },
      { title: '' },
      { title: TITLE, defaultPath: tooLong },
      'a folder',
      null,
    ]) {
      await expect(chooseExtensionFolder(null, request, showOpenDialog)).rejects.toThrow(
        INVALID_FOLDER_REQUEST_MESSAGE,
      )
    }
    expect(showOpenDialog).not.toHaveBeenCalled()
  })
})
