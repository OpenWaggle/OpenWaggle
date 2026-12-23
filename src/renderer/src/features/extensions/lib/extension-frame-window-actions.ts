/**
 * The actions an extension frame asks its parent window to take with the window's own UI: open a
 * web link in the browser, or show the folder dialog. Neither goes through the capability broker,
 * so neither needs a declared capability. The person sees each one happen, and the frame learns
 * only the link it gave or the folder the person chose.
 */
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
 * One frame's folder dialog. A frame has at most one open at a time: while it is open, another
 * request answers null at once, so a frame cannot stack dialogs on the window. A request the
 * window cannot read, and a dialog that fails, answer null too.
 */
export function createFrameFolderChooser() {
  let open = false

  return async function chooseFrameFolder(request: unknown) {
    const decoded = safeDecodeUnknown(extensionFolderDialogRequestSchema, request)
    if (!decoded.success) {
      logger.warn('An extension frame asked for a folder dialog it described wrongly', {
        issues: decoded.issues,
      })
      return null
    }
    if (open) return null
    open = true
    try {
      const chosen = await api.chooseExtensionFolder(decoded.data)
      const result: FrameChosenFolder = chosen === null ? null : { path: chosen }
      return result
    } catch (error) {
      logger.warn('The folder dialog for an extension frame failed', { error: String(error) })
      return null
    } finally {
      open = false
    }
  }
}
