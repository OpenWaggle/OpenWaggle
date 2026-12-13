// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

const { ipcRenderer } = vi.hoisted(() => ({
  ipcRenderer: { on: vi.fn(), send: vi.fn() },
}))
vi.mock('electron', () => ({ ipcRenderer }))

const { showBrowserPreviewPictureInPictureFrame } =
  await import('../browser-preview-picture-in-picture-preload')
const {
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL,
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL,
} = await import('../browser-preview-picture-in-picture-channel')
const { buildBrowserPreviewPictureInPictureUrl } =
  await import('../browser-preview-picture-in-picture-operation')

// Read at import, before the per-test mock reset clears the preload's registration.
const frameListener = ipcRenderer.on.mock.calls.find(
  ([channel]) => channel === BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL,
)?.[1]

const FRAME = { sequence: 3, source: 'data:image/jpeg;base64,AQID' }

function viewerBody() {
  const html = decodeURIComponent(buildBrowserPreviewPictureInPictureUrl())
  return new DOMParser().parseFromString(html, 'text/html').body.innerHTML
}

describe('picture-in-picture viewer preload', () => {
  it('shows a frame sent as data in the viewer image and answers for it', () => {
    document.body.innerHTML = viewerBody()
    if (typeof frameListener !== 'function') {
      throw new Error('The preload registered no frame listener.')
    }

    frameListener({}, FRAME)

    expect(document.querySelector('img')?.getAttribute('src')).toBe(FRAME.source)
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL,
      { sequence: 3, delivered: true },
    )
  })

  it.each([
    ['a frame that is not a JPEG data URL', { sequence: 1, source: 'javascript:alert(1)' }, null],
    ['a message with no sequence', { source: FRAME.source }, null],
  ])('ignores %s', (_name, frame, expected) => {
    document.body.innerHTML = viewerBody()

    expect(showBrowserPreviewPictureInPictureFrame(document, frame)).toBe(expected)
    expect(document.querySelector('img')?.hasAttribute('src')).toBe(false)
  })

  it('answers undelivered before the viewer document has its image', () => {
    document.body.innerHTML = ''

    expect(showBrowserPreviewPictureInPictureFrame(document, FRAME)).toEqual({
      sequence: 3,
      delivered: false,
    })
  })
})
