/**
 * The no-argument functions that drive the element picker in its isolated world
 * (`runBrowserPreviewIsolatedWorldScript`). The picker itself is the emitted isolated-world script
 * (`element-picker/browser-preview-element-picker-entry.ts`), which declares the globals these
 * read. Like every page function they are self-contained
 * (`browser-preview-page-functions-self-contained.unit.test.ts`).
 */
export function startBrowserPreviewElementPickerInPage() {
  return globalThis.__openwaggleBrowserPreviewElementPickerStart?.() ?? null
}

export function cancelBrowserPreviewElementPickerInPage() {
  const state = globalThis.__openwaggleBrowserPreviewElementPicker
  if (state === undefined) return false
  state.cancel()
  return true
}

export function completeBrowserPreviewElementPickerCaptureInPage() {
  const state = globalThis.__openwaggleBrowserPreviewElementPicker
  if (state === undefined) return false
  state.completeCapture()
  return true
}
