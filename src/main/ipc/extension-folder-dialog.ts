/**
 * The window's folder dialog for an extension frame's `openWaggle.actions.chooseFolder`. The frame
 * asks its parent window, which asks here; nothing reaches the Session Host. Like the project and
 * install folder pickers, it calls the native dialog through `showOpenDialog`, so under
 * non-disruptive automation the blocker rejects before any dialog appears, and a test that
 * replaced `dialog.showOpenDialog` gets its own answer. A blocked dialog answers `null`, as a cancel
 * does, so an extension under automation sees no error.
 */
import { safeDecodeUnknown } from '@shared/schema'
import { extensionFolderDialogWindowRequestSchema } from '@shared/schemas/extension-folder-dialog-window'
import { AutomationDesktopUiError } from '../desktop-automation-policy'
import { createLogger } from '../logger'
import type { DesktopDialogsShape, OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'

const logger = createLogger('extensions')
/** Control characters, which include line breaks, and the Unicode line and paragraph separators. */
const LINE_BREAKING = /[\p{Cc}\u2028\u2029]+/gu

/** The dialog's text on one line: a frame's title or a manifest name cannot add lines to it. */
function singleLine(text: string) {
  return text
    .replace(LINE_BREAKING, ' ')
    .replace(/\s{2,}/gu, ' ')
    .trim()
}

export const INVALID_FOLDER_REQUEST_MESSAGE = 'The folder dialog request is not valid.'

/** The chosen folder's path, or null when the person cancelled or automation blocked the dialog. */
export async function chooseExtensionFolder(
  owner: DesktopWindow | null,
  request: unknown,
  showOpenDialog: DesktopDialogsShape['showOpenDialog'],
) {
  const decoded = safeDecodeUnknown(extensionFolderDialogWindowRequestSchema, request)
  if (!decoded.success) {
    logger.warn('An extension asked for a folder dialog the window cannot read', {
      issues: decoded.issues,
    })
    throw new Error(INVALID_FOLDER_REQUEST_MESSAGE)
  }
  // The title names the extension and its ID. macOS shows a sheet that may hide the title, so the
  // same line is the message above the folder list there.
  const title = singleLine(decoded.data.title)
  const dialog = {
    title,
    message: title,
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
