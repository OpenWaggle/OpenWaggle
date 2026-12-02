import type { Buffer } from 'node:buffer'
import { DOUBLE_FACTOR } from '@shared/constants/math'
import { BROWSER_PREVIEW_LIMITS } from '@shared/types/browser-preview'
import type { WebContents } from 'electron'
import type { BrowserPreviewImageDimensions } from './browser-preview-favicon-dimensions'
import {
  BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL,
  BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
  type BrowserPreviewFaviconRasterRequest,
  isBrowserPreviewFaviconRasterResult,
} from './browser-preview-page-channel'

const RASTER_TIMEOUT_MS = 1_000
const FAVICON_RASTER_SIZE = 32
const BASE64_GROUP_SIZE = 4

interface RasterGate {
  generation: number
  launchAllowed?: Promise<void>
}

const rasterGates = new WeakMap<WebContents, RasterGate>()

type RasterContents = Pick<WebContents, 'ipc' | 'send' | 'on'>

/** Each preview contents' unanswered raster requests, by request id. */
const pendingRasters = new WeakMap<RasterContents, Map<number, (dataUrl: unknown) => void>>()
let nextRasterRequestId = 0

export type BrowserPreviewFaviconCaptureResult =
  | { readonly kind: 'captured'; readonly dataUrl: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'timed-out' }

function validPngDataUrl(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > BROWSER_PREVIEW_LIMITS.FAVICON_DATA_URL_LENGTH ||
    !value.startsWith('data:image/png;base64,')
  ) {
    return false
  }
  const payload = value.slice('data:image/png;base64,'.length)
  return (
    payload.length > 0 &&
    payload.length % BASE64_GROUP_SIZE !== 1 &&
    /^[a-z0-9+/]*={0,2}$/iu.test(payload)
  )
}

function rasterRequest(
  requestId: number,
  mime: string,
  buffer: Buffer,
  dimensions: BrowserPreviewImageDimensions,
) {
  const scale = Math.min(
    FAVICON_RASTER_SIZE / dimensions.width,
    FAVICON_RASTER_SIZE / dimensions.height,
  )
  const width = Math.max(1, Math.round(dimensions.width * scale))
  const height = Math.max(1, Math.round(dimensions.height * scale))
  return {
    requestId,
    mime,
    bytes: new Uint8Array(buffer),
    size: FAVICON_RASTER_SIZE,
    x: (FAVICON_RASTER_SIZE - width) / DOUBLE_FACTOR,
    y: (FAVICON_RASTER_SIZE - height) / DOUBLE_FACTOR,
    width,
    height,
  } satisfies BrowserPreviewFaviconRasterRequest
}

/**
 * Asks the preview page's preload to rasterize the icon (`browser-preview-favicon-raster-page.ts`)
 * and resolves with its answer. `webContents.ipc` hears only this preview's own page, and the
 * answer is checked again before use (`validPngDataUrl`).
 */
function requestPageRaster(contents: RasterContents, request: BrowserPreviewFaviconRasterRequest) {
  let pending = pendingRasters.get(contents)
  if (pending === undefined) {
    const requests = new Map<number, (dataUrl: unknown) => void>()
    pending = requests
    pendingRasters.set(contents, requests)
    contents.ipc.on(BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL, (_event, result: unknown) => {
      if (!isBrowserPreviewFaviconRasterResult(result)) return
      const resolve = requests.get(result.requestId)
      requests.delete(result.requestId)
      resolve?.(result.dataUrl)
    })
    // A document that goes away never answers: settle its requests, so the launch gate opens.
    const settleAll = () => {
      for (const resolve of requests.values()) resolve(null)
      requests.clear()
    }
    contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) settleAll()
    })
    contents.on('render-process-gone', settleAll)
    contents.on('destroyed', settleAll)
  }
  const requests = pending
  return new Promise<unknown>((resolve) => {
    requests.set(request.requestId, resolve)
    contents.send(BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL, request)
  }).finally(() => requests.delete(request.requestId))
}

async function waitForLaunch(previous: Promise<void>, signal: AbortSignal) {
  if (signal.aborted) return
  await new Promise<void>((resolve) => {
    const finish = () => {
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
    void previous.then(finish)
  })
}

async function logicalRasterResult(execution: Promise<unknown>, signal: AbortSignal) {
  return new Promise<{ readonly timedOut: boolean; readonly value: unknown }>((resolve) => {
    const timeout = AbortSignal.timeout(RASTER_TIMEOUT_MS)
    let settled = false
    const finish = (timedOut: boolean, value: unknown) => {
      if (settled) return
      settled = true
      timeout.removeEventListener('abort', onTimeout)
      signal.removeEventListener('abort', onAbort)
      resolve({ timedOut, value })
    }
    const onTimeout = () => finish(true, null)
    const onAbort = () => finish(false, null)
    timeout.addEventListener('abort', onTimeout, { once: true })
    signal.addEventListener('abort', onAbort, { once: true })
    void execution.then(
      (value) => finish(false, value),
      () => finish(false, null),
    )
    if (signal.aborted) onAbort()
  })
}

export async function rasterizeBrowserPreviewFavicon(
  contents: WebContents,
  mime: string,
  buffer: Buffer,
  dimensions: BrowserPreviewImageDimensions,
  signal: AbortSignal,
) {
  const gate = rasterGates.get(contents) ?? { generation: 0 }
  rasterGates.set(contents, gate)
  const generation = ++gate.generation
  if (gate.launchAllowed) await waitForLaunch(gate.launchAllowed, signal)
  if (signal.aborted || generation !== gate.generation) {
    return { kind: 'none' } satisfies BrowserPreviewFaviconCaptureResult
  }
  nextRasterRequestId += 1
  const execution = requestPageRaster(
    contents,
    rasterRequest(nextRasterRequestId, mime, buffer, dimensions),
  )
  const launchAllowed = execution.then(
    () => undefined,
    () => undefined,
  )
  gate.launchAllowed = launchAllowed
  void launchAllowed.then(() => {
    if (gate.launchAllowed === launchAllowed) delete gate.launchAllowed
  })
  const result = await logicalRasterResult(execution, signal)
  if (result.timedOut) return { kind: 'timed-out' } satisfies BrowserPreviewFaviconCaptureResult
  return (
    validPngDataUrl(result.value) ? { kind: 'captured', dataUrl: result.value } : { kind: 'none' }
  ) satisfies BrowserPreviewFaviconCaptureResult
}
