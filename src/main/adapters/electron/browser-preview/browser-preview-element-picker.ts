import { platformPath } from '../../../platform/platform-services'
import { safeDecodeUnknown } from '@shared/schema'
import { browserPreviewElementPickPayloadSchema } from '@shared/schemas/browser-preview-controls'
import type { PreparedAttachment } from '@shared/types/agent'
import type {
  BrowserPreviewAnnotation,
  BrowserPreviewElementPickPayload,
  BrowserPreviewScreenshotArtifact,
} from '@shared/types/browser-preview-controls'
import type { Rectangle, WebContents } from 'electron'
import { getBrowserPreviewArtifactStore } from './browser-preview-artifacts'
import {
  cancelBrowserPreviewElementPickerInPage,
  completeBrowserPreviewElementPickerCaptureInPage,
  startBrowserPreviewElementPickerInPage,
} from './browser-preview-element-picker-page-functions'
import {
  BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME,
  readEmittedBrowserPreviewScript,
  runBrowserPreviewIsolatedWorldScript,
} from './browser-preview-isolated-world-script'
import { assertBrowserPreviewContentsAvailable } from './browser-preview-quarantine'

interface ActivePick {
  readonly token: string
  readonly contents: WebContents
  readonly cancel: () => void
}

interface ElementPickerArtifactStore {
  captureScreenshot(
    previewId: string,
    contents: WebContents,
    clip?: Rectangle,
  ): Promise<BrowserPreviewScreenshotArtifact>
  prepareAnnotationAttachment(
    payload: BrowserPreviewElementPickPayload,
    screenshot: BrowserPreviewScreenshotArtifact,
  ): Promise<PreparedAttachment | null>
}

const PICKER_CONTROL_TIMEOUT_MS = 1_000

/**
 * The picker's isolated world. The page can see the painted overlay but cannot reach its closed
 * shadow root or the controller stored on this world's global object.
 */
export const BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID = 1_704

/** The picker script the main build emits beside the bundle (`main-worker-entries.ts`). */
function elementPickerScriptPath() {
  return platformPath().join(__dirname, BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME)
}

async function executePickerControl(contents: WebContents, pageFunction: () => boolean) {
  if (contents.isDestroyed()) return
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve()
    }
    const timeout = setTimeout(finish, PICKER_CONTROL_TIMEOUT_MS)
    void runBrowserPreviewIsolatedWorldScript(contents, BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID, {
      pageFunction,
    }).then(finish, finish)
  })
}

function captureClip(payload: BrowserPreviewElementPickPayload, scale: number) {
  const rect = payload.captureRect
  const boundedScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  const x = Math.floor(rect.x * boundedScale)
  const y = Math.floor(rect.y * boundedScale)
  return {
    x,
    y,
    width: Math.max(1, Math.ceil((rect.x + rect.width) * boundedScale) - x),
    height: Math.max(1, Math.ceil((rect.y + rect.height) * boundedScale) - y),
  }
}

function decodePickPayload(value: unknown) {
  if (value === null) return null
  const decoded = safeDecodeUnknown(browserPreviewElementPickPayloadSchema, value)
  if (decoded.success) return decoded.data
  throw new Error(
    `Browser preview element picker returned invalid data: ${decoded.issues.join('; ')}`,
  )
}

/** Waits for `work`, then for `release` whether `work` succeeded or not. */
async function settledBefore<T>(work: Promise<T>, release: () => Promise<void>) {
  try {
    return await work
  } finally {
    await release()
  }
}

export class BrowserPreviewElementPicker {
  private readonly active = new Map<string, ActivePick>()

  private artifacts: ElementPickerArtifactStore | null

  private readonly readScript: (scriptPath: string) => Promise<string>

  constructor(
    artifacts: ElementPickerArtifactStore | null = null,
    readScript: (scriptPath: string) => Promise<string> = readEmittedBrowserPreviewScript,
  ) {
    this.artifacts = artifacts
    this.readScript = readScript
  }

  async pick(pickKey: string, previewId: string, contents: WebContents, captureScale = 1) {
    assertBrowserPreviewContentsAvailable(contents)
    if (contents.isDestroyed()) throw new Error('Browser preview content is no longer available.')
    if (this.active.has(pickKey)) await this.cancel(pickKey)
    assertBrowserPreviewContentsAvailable(contents)
    const token = globalThis.crypto.randomUUID()
    let signalCancellation: () => void = () => undefined
    const cancelled = new Promise<null>((resolve) => {
      signalCancellation = () => resolve(null)
    })
    this.active.set(pickKey, { token, contents, cancel: signalCancellation })
    let overlayReleased = false
    const releaseOverlay = async () => {
      if (overlayReleased || contents.isDestroyed()) return
      overlayReleased = true
      await executePickerControl(contents, completeBrowserPreviewElementPickerCaptureInPage)
    }

    try {
      const raw: unknown = await Promise.race([
        runBrowserPreviewIsolatedWorldScript(
          contents,
          BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID,
          {
            scriptPath: elementPickerScriptPath(),
            pageFunction: startBrowserPreviewElementPickerInPage,
            // A cancel() between loading the script and starting would otherwise leave an overlay.
            beforePageFunction: () => this.active.get(pickKey)?.token === token,
          },
          this.readScript,
        ),
        cancelled,
      ])
      if (this.active.get(pickKey)?.token !== token) return null
      const payload = decodePickPayload(raw)
      if (payload === null) return null
      const artifacts = this.getArtifacts()
      const screenshot = await settledBefore(
        artifacts.captureScreenshot(previewId, contents, captureClip(payload, captureScale)),
        releaseOverlay,
      )
      if (this.active.get(pickKey)?.token !== token) return null
      const attachment = await artifacts.prepareAnnotationAttachment(payload, screenshot)
      if (this.active.get(pickKey)?.token !== token) return null
      return {
        id: globalThis.crypto.randomUUID(),
        previewId,
        pageUrl: payload.pageUrl,
        pageTitle: payload.pageTitle,
        comment: payload.comment,
        element: payload.elements[0]?.element ?? null,
        elements: payload.elements,
        regions: payload.regions,
        strokes: payload.strokes,
        styleChanges: payload.styleChanges,
        captureRect: payload.captureRect,
        createdAt: new Date().toISOString(),
        screenshot,
        attachment,
      } satisfies BrowserPreviewAnnotation
    } finally {
      await releaseOverlay()
      if (this.active.get(pickKey)?.token === token) this.active.delete(pickKey)
    }
  }

  async cancel(pickKey: string) {
    const active = this.active.get(pickKey)
    if (active === undefined) return
    this.active.delete(pickKey)
    active.cancel()
    await executePickerControl(active.contents, cancelBrowserPreviewElementPickerInPage)
  }

  private getArtifacts() {
    this.artifacts ??= getBrowserPreviewArtifactStore()
    return this.artifacts
  }
}

export const browserPreviewElementPicker = new BrowserPreviewElementPicker()
