import { Buffer } from 'node:buffer'
import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureBrowserPreviewFavicon,
  selectBrowserPreviewFaviconCandidates,
} from '../browser-preview-favicon-capture'
import { browserPreviewImageDimensions } from '../browser-preview-favicon-dimensions'
import {
  BrowserPreviewManager,
  createOwner,
  createWindow,
  firstView,
  getBrowserPreviewElectronMocks,
  openInput,
} from './browser-preview-test-harness'
import { createFakePreviewPagePreload } from './browser-preview-page-preload-fake'

const electronMocks = getBrowserPreviewElectronMocks()
const RASTERIZED_ICON = 'data:image/png;base64,iVBORw0KGgo='

function pngHeader(width = 32, height = 32) {
  const buffer = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function faviconContents(rasterAnswer: () => string | null = () => RASTERIZED_ICON) {
  const pagePreload = createFakePreviewPagePreload()
  pagePreload.rasterAnswer.mockImplementation(rasterAnswer)
  const contents = fromPartial<WebContents>({
    ipc: pagePreload.ipc,
    on: vi.fn(),
    send: pagePreload.send,
    session: fromPartial<WebContents['session']>({ fetch: vi.fn() }),
  })
  return { contents, send: pagePreload.send }
}

describe('browser preview favicon capture', () => {
  beforeEach(() => {
    electronMocks.createdViews.splice(0)
    electronMocks.windowFromWebContents.mockReset()
  })

  it('bounds and deduplicates untrusted favicon candidate lists', () => {
    const candidates = Array.from({ length: 20 }, (_, index) => `https://example.com/${index}.png`)
    expect(selectBrowserPreviewFaviconCandidates([candidates[0] ?? '', ...candidates])).toEqual(
      candidates.slice(0, 8),
    )
  })

  it('rejects unsafe source dimensions before renderer decoding', () => {
    expect(browserPreviewImageDimensions(pngHeader(32, 32))).toEqual({ width: 32, height: 32 })
    expect(browserPreviewImageDimensions(pngHeader(2_000, 2_000))).toBeNull()
  })

  it('rasterizes a bounded inline icon without fetching it', async () => {
    const { contents, send } = faviconContents()
    const candidate = `data:image/png;base64,${pngHeader().toString('base64')}`

    await expect(
      captureBrowserPreviewFavicon({
        webContents: contents,
        pageUrl: 'https://example.com/page',
        candidates: [candidate],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ kind: 'captured', dataUrl: RASTERIZED_ICON })
    expect(contents.session.fetch).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledOnce()
  })

  it('reports no favicon when rasterizing a candidate throws', async () => {
    const { contents } = faviconContents(() => {
      throw new Error('Render frame was disposed.')
    })
    const candidate = `data:image/png;base64,${pngHeader().toString('base64')}`

    await expect(
      captureBrowserPreviewFavicon({
        webContents: contents,
        pageUrl: 'https://example.com/page',
        candidates: [candidate],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ kind: 'none' })
  })

  it('settles a raster the page never answers once its document goes away', async () => {
    const pagePreload = createFakePreviewPagePreload()
    pagePreload.send.mockImplementation(() => undefined)
    const events = new EventEmitter()
    const contents = fromPartial<WebContents>({
      ipc: pagePreload.ipc,
      on: events.on.bind(events),
      send: pagePreload.send,
      session: fromPartial<WebContents['session']>({ fetch: vi.fn() }),
    })
    const capture = captureBrowserPreviewFavicon({
      webContents: contents,
      pageUrl: 'https://example.com/page',
      candidates: [`data:image/png;base64,${pngHeader().toString('base64')}`],
      signal: new AbortController().signal,
    })
    await vi.waitFor(() => expect(pagePreload.send).toHaveBeenCalledOnce())

    events.emit('did-start-navigation', {}, 'https://example.com/next', false, true)

    await expect(capture).resolves.toEqual({ kind: 'none' })
  })

  it('publishes a favicon only for the live document origin', async () => {
    const ownerFixture = createOwner()
    const ownerWindow = createWindow()
    electronMocks.windowFromWebContents.mockReturnValue(ownerWindow.window)
    const manager = new BrowserPreviewManager()
    manager.open(ownerFixture.owner, openInput())
    const view = firstView()
    view.webContents.rasterAnswer.mockReturnValue(RASTERIZED_ICON)
    ownerFixture.send.mockClear()

    view.webContents.emit('page-favicon-updated', {}, [
      `data:image/png;base64,${pngHeader().toString('base64')}`,
    ])
    await vi.waitFor(() => {
      expect(ownerFixture.send).toHaveBeenCalledWith(
        'browser-preview:state',
        expect.objectContaining({
          favicon: expect.objectContaining({
            dataUrl: RASTERIZED_ICON,
            pageUrl: 'https://example.com',
          }),
        }),
      )
    })

    view.webContents.emit('did-navigate', {}, 'https://openwaggle.dev/')
    expect(ownerFixture.send).toHaveBeenLastCalledWith(
      'browser-preview:state',
      expect.objectContaining({ favicon: null }),
    )
  })
})
