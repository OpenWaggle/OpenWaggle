import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cancelBrowserPreviewElementPickerInPage,
  completeBrowserPreviewElementPickerCaptureInPage,
  startBrowserPreviewElementPickerInPage,
} from '../browser-preview-element-picker-page-functions'
import { runBrowserPreviewIsolatedWorldScript } from '../browser-preview-isolated-world-script'

const WORLD_ID = 1_704

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__openwaggleBrowserPreviewElementPicker')
  Reflect.deleteProperty(globalThis, '__openwaggleBrowserPreviewElementPickerStart')
})

describe('runBrowserPreviewIsolatedWorldScript', () => {
  it('runs the emitted script unmodified, then the typed function, in the same world', async () => {
    const execute = vi.fn(async () => 'answer')
    const contents = fromPartial<WebContents>({ executeJavaScriptInIsolatedWorld: execute })
    const readScript = vi.fn(async () => 'emitted picker bundle')

    await expect(
      runBrowserPreviewIsolatedWorldScript(
        contents,
        WORLD_ID,
        {
          scriptPath: '/app/out/main/picker.js',
          pageFunction: startBrowserPreviewElementPickerInPage,
        },
        readScript,
      ),
    ).resolves.toBe('answer')

    expect(readScript).toHaveBeenCalledWith('/app/out/main/picker.js')
    expect(execute).toHaveBeenNthCalledWith(1, WORLD_ID, [{ code: 'emitted picker bundle' }], true)
    expect(execute).toHaveBeenNthCalledWith(
      2,
      WORLD_ID,
      [{ code: expect.stringContaining(startBrowserPreviewElementPickerInPage.toString()) }],
      true,
    )
  })

  it('skips the typed function when the caller withdrew while the script loaded', async () => {
    const execute = vi.fn(async () => 'answer')
    const contents = fromPartial<WebContents>({ executeJavaScriptInIsolatedWorld: execute })

    await expect(
      runBrowserPreviewIsolatedWorldScript(
        contents,
        WORLD_ID,
        {
          scriptPath: '/app/out/main/picker.js',
          pageFunction: startBrowserPreviewElementPickerInPage,
          beforePageFunction: () => false,
        },
        async () => 'emitted picker bundle',
      ),
    ).resolves.toBeNull()

    expect(execute).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledWith(WORLD_ID, [{ code: 'emitted picker bundle' }], true)
  })

  it('runs only the typed function when there is no script to load', async () => {
    const execute = vi.fn(async () => true)
    const contents = fromPartial<WebContents>({ executeJavaScriptInIsolatedWorld: execute })

    await runBrowserPreviewIsolatedWorldScript(contents, WORLD_ID, {
      pageFunction: cancelBrowserPreviewElementPickerInPage,
    })

    expect(execute).toHaveBeenCalledOnce()
  })
})

describe('element picker page functions', () => {
  it('start the picker the emitted script installed, and answer null without one', async () => {
    expect(startBrowserPreviewElementPickerInPage()).toBeNull()
    globalThis.__openwaggleBrowserPreviewElementPickerStart = async () => null

    await expect(startBrowserPreviewElementPickerInPage()).resolves.toBeNull()
  })

  it('cancel or complete only a running picker', () => {
    expect(cancelBrowserPreviewElementPickerInPage()).toBe(false)
    expect(completeBrowserPreviewElementPickerCaptureInPage()).toBe(false)
    const state = { cancel: vi.fn(), completeCapture: vi.fn() }
    globalThis.__openwaggleBrowserPreviewElementPicker = state

    expect(cancelBrowserPreviewElementPickerInPage()).toBe(true)
    expect(completeBrowserPreviewElementPickerCaptureInPage()).toBe(true)
    expect(state.cancel).toHaveBeenCalledOnce()
    expect(state.completeCapture).toHaveBeenCalledOnce()
  })
})
