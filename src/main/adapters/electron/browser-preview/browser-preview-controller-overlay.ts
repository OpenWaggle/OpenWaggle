import type { BrowserPreviewControllerState } from '@shared/types/browser-preview'
import type { WebContents } from 'electron'
import { BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL } from './browser-preview-page-channel'

/**
 * Sends the controller state to the preview page's preload, which paints the agent's pointer
 * (`browser-preview-controller-overlay-page.ts`). A page still loading gets it again when loading
 * stops (`browser-preview-events.ts`).
 */
export function synchronizeBrowserPreviewControllerOverlay(
  contents: Pick<WebContents, 'isDestroyed' | 'send'>,
  controller: BrowserPreviewControllerState,
) {
  if (contents.isDestroyed()) return false
  try {
    contents.send(BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL, controller)
    return true
  } catch {
    // The page's renderer went away; the overlay is repainted after its next load.
    return false
  }
}
