/**
 * The actions an extension frame asks its parent window to take with the window's own UI: open a
 * web link in the browser, or show the folder dialog. Neither goes through the capability broker,
 * so neither needs a declared capability. The person sees each one happen, and the frame learns
 * only the link it gave or the folder the person chose.
 */
import { EXTENSION_FRAME_FOLDER_DIALOG } from '@shared/constants/extension-frame'
import { safeDecodeUnknown } from '@shared/schema'
import { extensionFolderDialogRequestSchema } from '@shared/schemas/extension-frame'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const EXTERNAL_LINK_PROTOCOLS = new Set(['http:', 'https:'])
const logger = createRendererLogger('extension-frame')

/** The folder a frame's `chooseFolder` resolves to, or null for a cancel. */
export type FrameChosenFolder = { readonly path: string } | null

function normalizedExternalUrl(url: string) {
  try {
    const parsedUrl = new URL(url)
    return EXTERNAL_LINK_PROTOCOLS.has(parsedUrl.protocol) ? parsedUrl.toString() : null
  } catch {
    return null
  }
}

export async function openFrameExternalUrl(url: string) {
  const externalUrl = normalizedExternalUrl(url)
  if (externalUrl === null) {
    return
  }

  try {
    await api.openExternal(externalUrl)
  } catch (error) {
    logger.warn('Failed to open extension external URL', { error: String(error) })
  }
}

/**
 * Whether this window shows a frame's folder dialog now. One for the whole window, whichever frame
 * asked: while it is open, any frame's request answers null at once, so frames cannot stack dialogs.
 */
let folderDialogOpen = false

/**
 * One frame's folder dialog, titled "<Extension> (<id>): <title>" so the person sees which
 * extension asks; the main process makes it one line. A request the window cannot read, one while
 * a dialog is open, and a dialog that fails all answer null.
 */
export function createFrameFolderChooser(extension: {
  readonly extensionId: string
  readonly extensionName: string
}) {
  return async function chooseFrameFolder(request: unknown) {
    const decoded = safeDecodeUnknown(extensionFolderDialogRequestSchema, request)
    if (!decoded.success) {
      logger.warn('An extension frame asked for a folder dialog it described wrongly', {
        issues: decoded.issues,
      })
      return null
    }
    if (folderDialogOpen) return null
    folderDialogOpen = true
    try {
      const title = decoded.data.title ?? EXTENSION_FRAME_FOLDER_DIALOG.DEFAULT_TITLE
      const chosen = await api.chooseExtensionFolder({
        title: `${extension.extensionName} (${extension.extensionId}): ${title}`,
        ...(decoded.data.defaultPath === undefined
          ? {}
          : { defaultPath: decoded.data.defaultPath }),
      })
      const result: FrameChosenFolder = chosen === null ? null : { path: chosen }
      return result
    } catch (error) {
      logger.warn('The folder dialog for an extension frame failed', { error: String(error) })
      return null
    } finally {
      folderDialogOpen = false
    }
  }
}
