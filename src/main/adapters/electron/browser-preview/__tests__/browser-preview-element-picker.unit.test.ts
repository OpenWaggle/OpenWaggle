import type { PreparedAttachment } from '@shared/types/agent'
import type {
  BrowserPreviewElementPickPayload,
  BrowserPreviewScreenshotArtifact,
} from '@shared/types/browser-preview-controls'
import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID,
  BrowserPreviewElementPicker,
} from '../browser-preview-element-picker'
import {
  cancelBrowserPreviewElementPickerInPage,
  completeBrowserPreviewElementPickerCaptureInPage,
  startBrowserPreviewElementPickerInPage,
} from '../browser-preview-element-picker-page-functions'
import { BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME } from '../browser-preview-isolated-world-script'

/** Stands in for the picker's isolated world: it answers each typed page function it is asked to run. */
const isolatedWorld = vi.hoisted(() => ({
  run: vi.fn<
    (
      contents: unknown,
      worldId: number,
      run: {
        readonly scriptPath?: string
        readonly pageFunction: () => unknown
        readonly beforePageFunction?: () => boolean
      },
    ) => Promise<unknown>
  >(),
}))
vi.mock('../browser-preview-isolated-world-script', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../browser-preview-isolated-world-script')>()),
  runBrowserPreviewIsolatedWorldScript: isolatedWorld.run,
}))

beforeEach(() => {
  isolatedWorld.run.mockReset()
})

const payload: BrowserPreviewElementPickPayload = {
  version: 2,
  pageUrl: 'http://localhost:3000/account',
  pageTitle: 'Account',
  comment: 'Align this with the heading.',
  elements: [
    {
      id: 'element-1',
      rect: { x: 12.25, y: 20.5, width: 80.5, height: 31.25 },
      element: {
        selector: 'main > button:nth-of-type(2)',
        tagName: 'button',
        id: null,
        classes: ['primary'],
        role: 'button',
        accessibleName: 'Save',
        text: 'Save',
        rect: { x: 12.25, y: 20.5, width: 80.5, height: 31.25 },
        htmlPreview: '<button class="primary">Save</button>',
        componentName: 'SaveButton',
        source: {
          functionName: 'SaveButton',
          fileName: '/src/SaveButton.tsx',
          lineNumber: 12,
          columnNumber: 5,
        },
        stack: [],
        styles: 'display: inline-flex;',
        pickedAt: '2026-09-05T10:00:00.000Z',
      },
    },
  ],
  regions: [],
  strokes: [],
  styleChanges: [],
  captureRect: { x: 12.25, y: 20.5, width: 80.5, height: 31.25 },
}

const screenshot: BrowserPreviewScreenshotArtifact = {
  id: 'screenshot-1',
  previewId: 'preview-1',
  path: '/private/browser-screenshot.png',
  mimeType: 'image/png',
  sizeBytes: 4,
  width: 81,
  height: 32,
  createdAt: '2026-09-05T10:00:00.000Z',
}

const attachment: PreparedAttachment = {
  id: screenshot.id,
  kind: 'image',
  origin: 'browser-preview',
  name: 'browser-screenshot.png',
  path: screenshot.path,
  mimeType: screenshot.mimeType,
  sizeBytes: screenshot.sizeBytes,
  extractedText: 'Browser preview annotation.',
  browserPreview: {
    pageUrl: payload.pageUrl,
    pageTitle: payload.pageTitle,
    selector: 'main > button:nth-of-type(2)',
    tagName: 'button',
    role: 'button',
    elementText: 'Save',
    comment: payload.comment,
  },
}

function fixture(result: unknown = payload) {
  isolatedWorld.run.mockImplementation(async (_contents, _worldId, run) =>
    run.pageFunction === startBrowserPreviewElementPickerInPage ? result : true,
  )
  const contents = fromPartial<WebContents>({
    capturePage: vi.fn(),
    isDestroyed: () => false,
  })
  const artifacts = {
    captureScreenshot: vi.fn(async () => screenshot),
    prepareAnnotationAttachment: vi.fn(async () => attachment),
  }
  return { artifacts, contents }
}

function expectPageFunctionRun(contents: WebContents, pageFunction: () => unknown) {
  expect(isolatedWorld.run).toHaveBeenCalledWith(
    contents,
    BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID,
    { pageFunction },
  )
}

describe('BrowserPreviewElementPicker', () => {
  it('collects validated page context in an isolated world and attaches a cropped screenshot', async () => {
    const { artifacts, contents } = fixture()
    const picker = new BrowserPreviewElementPicker(artifacts)

    const annotation = await picker.pick('owner-1:preview-1', 'preview-1', contents)

    expect(isolatedWorld.run).toHaveBeenCalledWith(
      contents,
      BROWSER_PREVIEW_ELEMENT_PICKER_WORLD_ID,
      {
        scriptPath: expect.stringContaining(BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME),
        pageFunction: startBrowserPreviewElementPickerInPage,
        beforePageFunction: expect.any(Function),
      },
      expect.any(Function),
    )
    expect(artifacts.captureScreenshot).toHaveBeenCalledWith('preview-1', contents, {
      x: 12,
      y: 20,
      width: 81,
      height: 32,
    })
    expect(artifacts.prepareAnnotationAttachment).toHaveBeenCalledWith(payload, screenshot)
    expect(annotation).toMatchObject({
      previewId: 'preview-1',
      pageUrl: payload.pageUrl,
      element: payload.elements[0]?.element,
      elements: payload.elements,
      screenshot,
      attachment,
    })
    expectPageFunctionRun(contents, completeBrowserPreviewElementPickerCaptureInPage)
  })

  it('rejects malformed or oversized page-derived picker results before capture', async () => {
    const { artifacts, contents } = fixture({
      ...payload,
      elements: payload.elements.map((target) => ({
        ...target,
        element: { ...target.element, selector: 'x'.repeat(2_049) },
      })),
    })
    const picker = new BrowserPreviewElementPicker(artifacts)

    await expect(picker.pick('owner-1:preview-1', 'preview-1', contents)).rejects.toThrow(
      'returned invalid data',
    )
    expect(artifacts.captureScreenshot).not.toHaveBeenCalled()
  })

  it('treats in-page cancellation as a normal null result', async () => {
    const { artifacts, contents } = fixture(null)
    const picker = new BrowserPreviewElementPicker(artifacts)

    await expect(picker.pick('owner-1:preview-1', 'preview-1', contents)).resolves.toBeNull()
    expect(artifacts.captureScreenshot).not.toHaveBeenCalled()
  })

  it('actively cancels an outstanding picker and ignores its stale result', async () => {
    const nativePick = Promise.withResolvers<unknown>()
    const { artifacts, contents } = fixture()
    isolatedWorld.run.mockImplementation(async (_contents, _worldId, run) =>
      run.pageFunction === startBrowserPreviewElementPickerInPage ? nativePick.promise : true,
    )
    const picker = new BrowserPreviewElementPicker(artifacts)
    const pending = picker.pick('owner-1:preview-1', 'preview-1', contents)

    await picker.cancel('owner-1:preview-1')
    nativePick.resolve(payload)

    await expect(pending).resolves.toBeNull()
    expectPageFunctionRun(contents, cancelBrowserPreviewElementPickerInPage)
    expect(artifacts.captureScreenshot).not.toHaveBeenCalled()
  })

  it('does not start the picker when a cancellation lands while its script loads', async () => {
    const scriptLoaded = Promise.withResolvers<void>()
    const { artifacts, contents } = fixture()
    let starts = 0
    let startRun: Promise<unknown> = Promise.resolve()
    isolatedWorld.run.mockImplementation((_contents, _worldId, run) => {
      if (run.scriptPath === undefined) return Promise.resolve(true)
      startRun = scriptLoaded.promise.then(() => {
        if (run.beforePageFunction?.() === false) return null
        starts += 1
        return payload
      })
      return startRun
    })
    const picker = new BrowserPreviewElementPicker(artifacts)
    const pending = picker.pick('owner-1:preview-1', 'preview-1', contents)

    await picker.cancel('owner-1:preview-1')
    scriptLoaded.resolve()

    await expect(pending).resolves.toBeNull()
    await startRun
    expect(starts).toBe(0)
    expectPageFunctionRun(contents, cancelBrowserPreviewElementPickerInPage)
  })

  it('finishes cancellation even when the page JavaScript thread stops responding', async () => {
    vi.useFakeTimers()
    try {
      const { artifacts, contents } = fixture()
      isolatedWorld.run.mockImplementation(() => new Promise<unknown>(() => undefined))
      const picker = new BrowserPreviewElementPicker(artifacts)
      const pendingPick = picker.pick('owner-1:preview-1', 'preview-1', contents)
      const pendingCancel = picker.cancel('owner-1:preview-1')

      await vi.runAllTimersAsync()

      await expect(pendingCancel).resolves.toBeUndefined()
      await expect(pendingPick).resolves.toBeNull()
      expect(artifacts.captureScreenshot).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('maps CSS element bounds through zoomed device presentation scale', async () => {
    const { artifacts, contents } = fixture()
    const picker = new BrowserPreviewElementPicker(artifacts)

    await picker.pick('owner-1:preview-1', 'preview-1', contents, 0.5)

    expect(artifacts.captureScreenshot).toHaveBeenCalledWith('preview-1', contents, {
      x: 6,
      y: 10,
      width: 41,
      height: 16,
    })
  })
})
