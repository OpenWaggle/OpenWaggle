/**
 * Build entry of the browser preview element picker. The main build emits this file as its own
 * self-contained script, which runs in an Electron isolated world: the page sees the painted
 * overlay but cannot reach its closed shadow root or the state on this world's global object.
 * Running it only installs the start function; the main process then calls it.
 */
import { startBrowserPreviewElementPicker } from './element-picker-lifecycle'

globalThis.__openwaggleBrowserPreviewElementPickerStart = startBrowserPreviewElementPicker
