import type { BrowserPreviewElementPickPayload } from '@shared/types/browser-preview-controls'

/**
 * What a running picker leaves on its isolated world's global object, so the main process can end
 * it: `cancel` resolves the pick with null and removes the overlay; `completeCapture` removes the
 * overlay once the screenshot of a submitted pick is taken.
 */
export interface BrowserPreviewElementPickerState {
  readonly cancel: () => void
  readonly completeCapture: () => void
}

/**
 * Starts a picker, cancelling one already running. Resolves with the annotation when the user
 * attaches it, or null when the picker is cancelled.
 */
export type BrowserPreviewElementPickerStart =
  () => Promise<BrowserPreviewElementPickPayload | null>

declare global {
  /** The running picker in this isolated world, if any. */
  var __openwaggleBrowserPreviewElementPicker: BrowserPreviewElementPickerState | undefined
  /** Set by the picker bundle (`browser-preview-element-picker-entry.ts`) when it runs. */
  var __openwaggleBrowserPreviewElementPickerStart: BrowserPreviewElementPickerStart | undefined
}
