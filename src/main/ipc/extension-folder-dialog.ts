/**
 * The window's folder dialog for an extension frame's `openWaggle.actions.chooseFolder`. The frame
 * asks its parent window, which asks here; nothing reaches the Session Host. Like the project and
 * install folder pickers, it calls the native dialog through `showOpenDialog`, so under
 * non-disruptive automation the blocker rejects before any dialog appears, and a test that
 * replaced `dialog.showOpenDialog` gets its own answer. A blocked dialog answers `null`, as a cancel
 * does, so an extension under automation sees no error.
 */
import { safeDecodeUnknown } from '@shared/schema'
import { extensionFolderDialogRequestSchema } from '@shared/schemas/extension-frame'
import { AutomationDesktopUiError } from '../desktop-automation-policy'
import { createLogger } from '../logger'
import type { DesktopDialogsShape, OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'

const logger = createLogger('extensions')

export const DEFAULT_FOLDER_DIALOG_TITLE = 'Choose a folder'
export const INVALID_FOLDER_REQUEST_MESSAGE = 'The folder dialog request is not valid.'

/** The chosen folder's path, or null when the person cancelled or automation blocked the dialog. */
export async function chooseExtensionFolder(
  owner: DesktopWindow | null,
  request: unknown,
  showOpenDialog: DesktopDialogsShape['showOpenDialog'],
) {
  const decoded = safeDecodeUnknown(extensionFolderDialogRequestSchema, request)
  if (!decoded.success) {
    logger.warn('An extension asked for a folder dialog the window cannot read', {
      issues: decoded.issues,
    })
    throw new Error(INVALID_FOLDER_REQUEST_MESSAGE)
  }
  const dialog = {
    title: decoded.data.title ?? DEFAULT_FOLDER_DIALOG_TITLE,
    ...(decoded.data.defaultPath === undefined ? {} : { defaultPath: decoded.data.defaultPath }),
    properties: ['openDirectory', 'createDirectory'],
  } satisfies OpenDialogRequest
  try {
    const result = await showOpenDialog(owner, dialog)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  } catch (cause) {
    if (!(cause instanceof AutomationDesktopUiError)) throw cause
    logger.info('Automation blocked an extension folder dialog; it answers as cancelled')
    return null
  }
}
