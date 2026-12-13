// @vitest-environment jsdom

import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { synchronizeBrowserPreviewControllerOverlay } from '../browser-preview-controller-overlay'
import { paintBrowserPreviewControllerOverlay } from '../browser-preview-controller-overlay-page'
import { BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL } from '../browser-preview-page-channel'

function overlayPointer() {
  const host = document.querySelector('[data-openwaggle-browser-controller]')
  if (!(host instanceof HTMLElement)) throw new Error('No controller overlay host.')
  return host
}

describe('browser preview controller overlay', () => {
  it('sends the controller state to the page preload as data', () => {
    const send = vi.fn()
    const contents = fromPartial<WebContents>({ isDestroyed: () => false, send })
    const controller = { kind: 'agent', action: 'click', pointer: { x: 24, y: 42 } } as const

    expect(synchronizeBrowserPreviewControllerOverlay(contents, controller)).toBe(true)
    expect(send).toHaveBeenCalledWith(BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL, controller)
  })

  it('sends nothing to destroyed guest contents', () => {
    const send = vi.fn()
    const contents = fromPartial<WebContents>({ isDestroyed: () => true, send })

    expect(synchronizeBrowserPreviewControllerOverlay(contents, { kind: 'human' })).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('paints the agent pointer in guest CSS pixels, hidden from assistive technology', () => {
    const attachShadow = vi.spyOn(HTMLElement.prototype, 'attachShadow')

    paintBrowserPreviewControllerOverlay(document, {
      kind: 'agent',
      action: 'click',
      pointer: { x: 24, y: 42 },
    })

    const host = overlayPointer()
    expect(host.getAttribute('aria-hidden')).toBe('true')
    expect(attachShadow).toHaveBeenCalledWith({ mode: 'closed' })
    const shadow = attachShadow.mock.results[0]?.value
    if (!(shadow instanceof ShadowRoot)) throw new Error('No overlay shadow root.')
    const pointer = shadow.querySelector('.pointer')
    if (!(pointer instanceof HTMLElement)) throw new Error('No overlay pointer.')
    expect(pointer.style.transform).toBe('translate3d(24px, 42px, 0px)')
    expect(pointer.style.opacity).toBe('1')
    expect(pointer.querySelector('.pulse')).not.toBeNull()

    paintBrowserPreviewControllerOverlay(document, { kind: 'human' })

    expect(document.querySelectorAll('[data-openwaggle-browser-controller]')).toHaveLength(1)
    expect(pointer.style.opacity).toBe('0.18')
    attachShadow.mockRestore()
  })
})
