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

/** A PNG header and one more byte, so its base64 ends in padding. */
const paddedPng = Buffer.concat([pngHeader(), Buffer.from([0])])

function gifImage(width: number, height: number) {
  const header = Buffer.from('GIF89a', 'ascii')
  const screen = Buffer.alloc(7)
  screen.writeUInt16LE(width, 0)
  screen.writeUInt16LE(height, 2)
  const frame = Buffer.alloc(10)
  frame[0] = 0x2c
  frame.writeUInt16LE(width, 5)
  frame.writeUInt16LE(height, 7)
  // LZW code size, one data sub-block, the block terminator and the trailer.
  return Buffer.concat([header, screen, frame, Buffer.from([2, 1, 0, 0, 0x3b])])
}

function jpegImage(width: number, height: number) {
  const frame = Buffer.alloc(17)
  frame.writeUInt16BE(17, 0)
  frame[2] = 8
  frame.writeUInt16BE(height, 3)
  frame.writeUInt16BE(width, 5)
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0]), frame, Buffer.from([0xff, 0xd9])])
}

function webpImage(width: number, height: number) {
  const image = Buffer.alloc(30)
  image.write('RIFF', 0, 'ascii')
  image.write('WEBPVP8X', 8, 'ascii')
  image.writeUIntLE(width - 1, 24, 3)
  image.writeUIntLE(height - 1, 27, 3)
  return image
}

function icoImage(width: number, height: number) {
  const directory = Buffer.alloc(22)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(1, 4)
  directory[6] = width
  directory[7] = height
  directory.writeUInt32LE(24, 14)
  directory.writeUInt32LE(22, 18)
  return Buffer.concat([directory, pngHeader(width, height)])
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

  it.each([
    ['GIF', gifImage(40, 24), { width: 40, height: 24 }],
    ['JPEG', jpegImage(48, 32), { width: 48, height: 32 }],
    ['WebP', webpImage(300, 200), { width: 300, height: 200 }],
    ['ICO', icoImage(48, 48), { width: 48, height: 48 }],
    ['truncated JPEG', jpegImage(48, 32).subarray(0, 12), null],
  ])('reads the dimensions of a %s icon', (_format, image, dimensions) => {
    expect(browserPreviewImageDimensions(image)).toEqual(dimensions)
  })

  it.each([
    ['padded base64', `data:image/png;base64,${paddedPng.toString('base64')}`, 'captured'],
    [
      'unpadded base64',
      `data:image/png;base64,${paddedPng.toString('base64').replace(/=+$/u, '')}`,
      'captured',
    ],
    [
      'percent-encoded bytes',
      `data:image/png,${[...pngHeader()].map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join('')}`,
      'captured',
    ],
    // The same bytes with non-zero padding bits: Node decodes them, the capture refuses them.
    [
      'non-canonical base64',
      `data:image/png;base64,${paddedPng.toString('base64').replace(/AA==$/u, 'AB==')}`,
      'none',
    ],
  ])('decodes an inline icon given as %s', async (_encoding, candidate, kind) => {
    const { contents } = faviconContents()

    await expect(
      captureBrowserPreviewFavicon({
        webContents: contents,
        pageUrl: 'https://example.com/page',
        candidates: [candidate],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual(expect.objectContaining({ kind }))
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
