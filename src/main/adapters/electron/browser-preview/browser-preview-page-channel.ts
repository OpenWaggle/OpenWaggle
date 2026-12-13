import type { BrowserPreviewControllerState } from '@shared/types/browser-preview'

/**
 * The browser preview page preload's contract with the main process
 * (`browser-preview-page-preload.ts`): main sends the agent's controller state and favicon raster
 * requests as data; the preload answers each raster request. The preload is its own preload build
 * entry, so this module imports only types.
 */
export const BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL = 'browser-preview-page:controller'
export const BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL = 'browser-preview-page:favicon-raster'
export const BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL = 'browser-preview-page:favicon-rastered'
/** The preload's file name in `out/preload`, beside the app's own preload. */
export const BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME = 'browser-preview-page.js'

/** An image to draw centred in a `size` square PNG, the way a favicon is shown. */
export interface BrowserPreviewFaviconRasterRequest {
  readonly requestId: number
  readonly mime: string
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly size: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface BrowserPreviewFaviconRasterResult {
  readonly requestId: number
  /** A PNG data URL, or null when the page could not decode or draw the image. */
  readonly dataUrl: string | null
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

export function isBrowserPreviewControllerState(
  value: unknown,
): value is BrowserPreviewControllerState {
  if (!isObject(value) || !('kind' in value)) return false
  if (value.kind === 'human') return true
  if (value.kind !== 'agent' || !('action' in value) || typeof value.action !== 'string') {
    return false
  }
  if (!('pointer' in value)) return false
  const pointer = value.pointer
  return (
    pointer === null ||
    (isObject(pointer) &&
      'x' in pointer &&
      typeof pointer.x === 'number' &&
      'y' in pointer &&
      typeof pointer.y === 'number')
  )
}

export function isBrowserPreviewFaviconRasterRequest(
  value: unknown,
): value is BrowserPreviewFaviconRasterRequest {
  return (
    isObject(value) &&
    'requestId' in value &&
    typeof value.requestId === 'number' &&
    'mime' in value &&
    typeof value.mime === 'string' &&
    'bytes' in value &&
    value.bytes instanceof Uint8Array &&
    ['size', 'x', 'y', 'width', 'height'].every(
      (key) => key in value && typeof Reflect.get(value, key) === 'number',
    )
  )
}

export function isBrowserPreviewFaviconRasterResult(
  value: unknown,
): value is BrowserPreviewFaviconRasterResult {
  return (
    isObject(value) &&
    'requestId' in value &&
    typeof value.requestId === 'number' &&
    'dataUrl' in value &&
    (value.dataUrl === null || typeof value.dataUrl === 'string')
  )
}
