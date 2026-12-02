// @vitest-environment jsdom

import { safeDecodeUnknown } from '@shared/schema'
import { browserPreviewElementPickPayloadSchema } from '@shared/schemas/browser-preview-controls'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startBrowserPreviewElementPicker } from '../element-picker-lifecycle'

const OVERLAY_SELECTOR = '[data-openwaggle-browser-annotation-ui]'

const attachShadow = vi.spyOn(HTMLElement.prototype, 'attachShadow')
let elementsAtPoint: Element[] = []

beforeEach(() => {
  attachShadow.mockClear()
  elementsAtPoint = []
  // jsdom has no layout, so the page's hit testing is stubbed: every point holds `elementsAtPoint`.
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => elementsAtPoint,
  })
  document.body.innerHTML =
    '<main><button id="save" class="primary action">Save</button><p>Notes</p></main>'
})

afterEach(() => {
  globalThis.__openwaggleBrowserPreviewElementPicker?.cancel()
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

/** The overlay's closed shadow root, which only the picker itself holds a reference to. */
function overlayShadow() {
  const result = attachShadow.mock.results.at(-1)
  if (result?.type !== 'return') throw new Error('The picker attached no shadow root.')
  return result.value
}

function overlayControl<T extends Element>(selector: string, type: new () => T) {
  const control = overlayShadow().querySelector(selector)
  if (!(control instanceof type)) throw new Error(`No overlay control matches ${selector}.`)
  return control
}

function savedButton() {
  const button = document.querySelector('#save')
  if (!(button instanceof HTMLButtonElement)) throw new Error('The page has no #save button.')
  return button
}

function pointer(type: string, target: EventTarget, x: number, y: number, shiftKey = false) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: x,
      clientY: y,
      shiftKey,
    }),
  )
}

function pressKey(target: EventTarget, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true, key }))
}

function decodePayload(value: unknown) {
  const decoded = safeDecodeUnknown(browserPreviewElementPickPayloadSchema, value)
  if (!decoded.success) throw new Error(decoded.issues.join('; '))
  return decoded.data
}

function pickSaveButton() {
  const button = savedButton()
  elementsAtPoint = [button, document.body, document.documentElement]
  pointer('pointerdown', button, 10, 10)
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  return button
}

describe('browser preview element picker', () => {
  it('installs only its start function when the bundle entry runs', async () => {
    await import('../browser-preview-element-picker-entry')

    expect(globalThis.__openwaggleBrowserPreviewElementPickerStart).toBe(
      startBrowserPreviewElementPicker,
    )
    expect(globalThis.__openwaggleBrowserPreviewElementPicker).toBeUndefined()
    expect(document.querySelector(OVERLAY_SELECTOR)).toBeNull()
  })

  it('resolves a payload the main process accepts after a clicked element is attached', async () => {
    const pick = startBrowserPreviewElementPicker()
    const pageClick = vi.fn()
    savedButton().addEventListener('click', pageClick)

    pickSaveButton()
    const comment = overlayControl('textarea', HTMLTextAreaElement)
    comment.value = '  Make   this\nbigger  '
    overlayControl('button.primary', HTMLButtonElement).click()

    const payload = decodePayload(await pick)
    expect(pageClick).not.toHaveBeenCalled()
    expect(payload).toMatchObject({
      version: 2,
      comment: 'Make this bigger',
      regions: [],
      strokes: [],
      styleChanges: [],
    })
    expect(payload.elements).toHaveLength(1)
    expect(payload.elements[0]?.element).toMatchObject({
      selector: '#save',
      tagName: 'button',
      id: 'save',
      classes: ['primary', 'action'],
      text: 'Save',
      accessibleName: 'Save',
    })
  })

  it.each([
    [
      'the main process cancels it',
      () => globalThis.__openwaggleBrowserPreviewElementPicker?.cancel(),
    ],
    ['Escape is pressed in the page', () => pressKey(document.body, 'Escape')],
    [
      'its cancel button is clicked',
      () =>
        overlayControl('button.icon[aria-label="Cancel annotation"]', HTMLButtonElement).click(),
    ],
  ])('resolves null and removes the overlay when %s', async (_name, cancel) => {
    const pick = startBrowserPreviewElementPicker()
    pickSaveButton()

    cancel()

    await expect(pick).resolves.toBeNull()
    expect(document.querySelector(OVERLAY_SELECTOR)).toBeNull()
    expect(document.documentElement.hasAttribute('data-openwaggle-annotation-tool')).toBe(false)
    expect(globalThis.__openwaggleBrowserPreviewElementPicker).toBeUndefined()
  })

  it('cancels the running picker when a second one starts', async () => {
    const first = startBrowserPreviewElementPicker()
    const firstState = globalThis.__openwaggleBrowserPreviewElementPicker

    const second = startBrowserPreviewElementPicker()

    await expect(first).resolves.toBeNull()
    expect(globalThis.__openwaggleBrowserPreviewElementPicker).toBeDefined()
    expect(globalThis.__openwaggleBrowserPreviewElementPicker).not.toBe(firstState)
    expect(document.querySelectorAll(`html > div${OVERLAY_SELECTOR}`)).toHaveLength(1)
    globalThis.__openwaggleBrowserPreviewElementPicker?.cancel()
    await expect(second).resolves.toBeNull()
  })

  it('keeps the overlay hidden after a submit until the capture completes, then restores the page', async () => {
    const pick = startBrowserPreviewElementPicker()
    const button = pickSaveButton()
    overlayControl('button.icon[aria-label="Expand style editor"]', HTMLButtonElement).click()
    const fontSize = overlayControl('input[aria-label="Font size (px)"]', HTMLInputElement)
    fontSize.value = '24'
    fontSize.dispatchEvent(new Event('input'))
    expect(button.style.getPropertyValue('font-size')).toBe('24px')

    pressKey(overlayControl('textarea', HTMLTextAreaElement), 'Enter')
    const payload = decodePayload(await pick)

    expect(payload.styleChanges).toEqual([
      expect.objectContaining({
        targetId: payload.elements[0]?.id,
        selector: '#save',
        property: 'font-size',
        value: '24px',
      }),
    ])
    expect(document.querySelector(OVERLAY_SELECTOR)).not.toBeNull()
    expect(overlayControl('.toolbar', HTMLDivElement).style.display).toBe('none')

    globalThis.__openwaggleBrowserPreviewElementPicker?.completeCapture()

    expect(document.querySelector(OVERLAY_SELECTOR)).toBeNull()
    expect(globalThis.__openwaggleBrowserPreviewElementPicker).toBeUndefined()
    expect(button.style.getPropertyValue('font-size')).toBe('')
  })

  it('marks an empty area as a region and keeps a freehand drawing', async () => {
    const pick = startBrowserPreviewElementPicker()

    pressKey(document.body, 'r')
    pointer('pointerdown', document.body, 100, 100)
    pointer('pointerup', document.body, 160, 140)
    pressKey(document.body, 'd')
    pointer('pointerdown', document.body, 300, 300)
    pointer('pointermove', document.body, 320, 310)
    pointer('pointerup', document.body, 340, 330)
    overlayControl('button.primary', HTMLButtonElement).click()

    const payload = decodePayload(await pick)
    expect(payload.elements).toEqual([])
    expect(payload.regions).toEqual([
      { id: 'region_1', rect: { x: 100, y: 100, width: 60, height: 40 } },
    ])
    expect(payload.strokes).toEqual([
      expect.objectContaining({
        id: 'stroke_2',
        color: '#3b82f6',
        width: 4,
        points: [
          { x: 300, y: 300 },
          { x: 320, y: 310 },
          { x: 340, y: 330 },
        ],
      }),
    ])
    expect(payload.captureRect).toEqual({ x: 80, y: 80, width: 287, height: 277 })
  })
})
