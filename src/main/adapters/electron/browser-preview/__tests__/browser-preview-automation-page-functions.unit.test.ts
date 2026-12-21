// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  browserPreviewPageClickPoint,
  browserPreviewPageScroll,
  browserPreviewPageSnapshot,
  browserPreviewPageType,
  browserPreviewPageWaitMatch,
} from '../../../browser-preview/browser-preview-automation-page-functions'

/** Stands in for Playwright's InjectedScript: `css=` selectors through `querySelector`. */
function installFakePlaywright() {
  const querySelector = vi.fn((selector: unknown, root: Node) => {
    if (typeof selector !== 'string' || !selector.startsWith('css=')) {
      throw new Error(`Unsupported selector ${String(selector)}`)
    }
    return root instanceof Document ? root.querySelector(selector.slice('css='.length)) : null
  })
  globalThis.__openWagglePlaywrightInjected = {
    parseSelector: (selector: string) => selector,
    querySelector,
    elementState: () => ({ matches: true }),
  }
  return querySelector
}

afterEach(() => {
  globalThis.__openWagglePlaywrightInjected = undefined
})

describe('browser preview automation page functions', () => {
  function runTypeExpression(text: string, clear: boolean) {
    return browserPreviewPageType({ locator: null, text, clear })
  }

  it('types text an agent supplied as data, never as code', () => {
    document.body.innerHTML = '<input id="editor">'
    installFakePlaywright()
    const text = `'); globalThis.compromised = true; ('`

    expect(browserPreviewPageType({ locator: 'css=#editor', text, clear: true })).toEqual({
      kind: 'ok',
    })
    expect(document.querySelector('input')?.value).toBe(text)
    expect(Reflect.has(globalThis, 'compromised')).toBe(false)
  })

  it('sets input values through the native setter and emits bubbling input events', () => {
    document.body.innerHTML = '<input value="old value">'
    const input = document.querySelector('input')
    if (!(input instanceof HTMLInputElement)) throw new Error('Expected input fixture.')
    const events: string[] = []
    input.addEventListener('input', (event) =>
      events.push(`${event.type}:${String(event.bubbles)}`),
    )
    input.addEventListener('change', (event) =>
      events.push(`${event.type}:${String(event.bubbles)}`),
    )
    Object.assign(document, { execCommand: () => false })
    input.focus()

    expect(runTypeExpression('new value', true)).toEqual({ kind: 'ok' })
    expect(input.value).toBe('new value')
    expect(events).toEqual(['input:true', 'change:true'])
  })

  it('sets textarea values through the native setter at the selected range', () => {
    document.body.innerHTML = '<textarea>before after</textarea>'
    const textarea = document.querySelector('textarea')
    if (!(textarea instanceof HTMLTextAreaElement)) {
      throw new Error('Expected textarea fixture.')
    }
    textarea.focus()
    textarea.setSelectionRange(7, 12)

    expect(runTypeExpression('during', false)).toEqual({ kind: 'ok' })
    expect(textarea.value).toBe('before during')
  })

  it('replaces contenteditable contents and emits bubbling edit events', () => {
    document.body.innerHTML = '<div contenteditable="true">old <strong>value</strong></div>'
    const editor = document.querySelector('div')
    if (!(editor instanceof HTMLElement)) throw new Error('Expected editor fixture.')
    Object.defineProperty(editor, 'isContentEditable', { configurable: true, value: true })
    const events: string[] = []
    editor.addEventListener('input', (event) =>
      events.push(`${event.type}:${String(event.bubbles)}`),
    )
    editor.addEventListener('change', (event) =>
      events.push(`${event.type}:${String(event.bubbles)}`),
    )
    editor.focus()

    expect(runTypeExpression('replacement', true)).toEqual({ kind: 'ok' })
    expect(editor.textContent).toBe('replacement')
    expect(events).toEqual(['input:true', 'change:true'])
  })

  it('replaces the active contenteditable selection without clearing surrounding content', () => {
    document.body.innerHTML = '<div contenteditable="true">before middle after</div>'
    const editor = document.querySelector('div')
    if (!(editor instanceof HTMLElement)) throw new Error('Expected editor fixture.')
    Object.defineProperty(editor, 'isContentEditable', { configurable: true, value: true })
    const textNode = editor.firstChild
    const selection = document.getSelection()
    if (textNode === null || selection === null) throw new Error('Expected selection fixture.')
    editor.focus()
    const range = document.createRange()
    range.setStart(textNode, 7)
    range.setEnd(textNode, 13)
    selection.removeAllRanges()
    selection.addRange(range)

    expect(runTypeExpression('during', false)).toEqual({ kind: 'ok' })
    expect(editor.textContent).toBe('before during after')
  })

  it('does not report success when a native control setter fails to change the value', () => {
    document.body.innerHTML = '<input value="old value">'
    const input = document.querySelector('input')
    if (!(input instanceof HTMLInputElement)) throw new Error('Expected input fixture.')
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
    if (descriptor === undefined) throw new Error('Expected native input value descriptor.')
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      ...descriptor,
      set: () => {},
    })
    input.focus()

    try {
      expect(runTypeExpression('new value', true)).toEqual({ kind: 'not-editable' })
    } finally {
      Object.defineProperty(HTMLInputElement.prototype, 'value', descriptor)
    }
  })

  it('does not report success when contenteditable clearing fails', () => {
    document.body.innerHTML = '<div contenteditable="true">old value</div>'
    const editor = document.querySelector('div')
    if (!(editor instanceof HTMLElement)) throw new Error('Expected editor fixture.')
    Object.defineProperty(editor, 'isContentEditable', { configurable: true, value: true })
    Object.assign(editor, { replaceChildren: () => undefined })
    editor.focus()

    expect(runTypeExpression('', true)).toEqual({ kind: 'not-editable' })
    expect(editor.textContent).toBe('old value')
  })

  it('does not report success when contenteditable insertion fails', () => {
    document.body.innerHTML = '<div contenteditable="true"></div>'
    const editor = document.querySelector('div')
    if (!(editor instanceof HTMLElement)) throw new Error('Expected editor fixture.')
    Object.defineProperty(editor, 'isContentEditable', { configurable: true, value: true })
    const descriptor = Object.getOwnPropertyDescriptor(Range.prototype, 'insertNode')
    if (descriptor === undefined) throw new Error('Expected native range insertion descriptor.')
    Object.defineProperty(Range.prototype, 'insertNode', {
      ...descriptor,
      value: () => undefined,
    })
    editor.focus()

    try {
      expect(runTypeExpression('new value', false)).toEqual({ kind: 'not-editable' })
    } finally {
      Object.defineProperty(Range.prototype, 'insertNode', descriptor)
    }
    expect(editor.textContent).toBe('')
  })

  it('scrolls the located element through the Playwright injected runtime', () => {
    document.body.innerHTML = '<div data-row="a"></div>'
    const row = document.querySelector('div')
    if (row === null) throw new Error('Expected row fixture.')
    const scrollBy = vi.fn()
    Object.assign(row, { scrollBy })
    const querySelector = installFakePlaywright()

    expect(
      browserPreviewPageScroll({ locator: 'css=[data-row="a"]', deltaX: 0, deltaY: 42 }),
    ).toEqual({ kind: 'ok' })
    expect(querySelector).toHaveBeenCalledWith('css=[data-row="a"]', document, true)
    expect(scrollBy).toHaveBeenCalledWith({ left: 0, top: 42, behavior: 'instant' })
  })

  it.each([
    ['every condition holds', { text: 'Saved', urlIncludes: '/' }, true],
    ['the text is missing', { text: 'Not there', urlIncludes: null }, false],
    ['the URL does not match', { text: null, urlIncludes: '/settings-nowhere' }, false],
  ])('matches a wait when %s', (_name, conditions, matched) => {
    document.body.innerHTML = '<button name="save">Saved</button>'
    Object.defineProperty(document.body, 'innerText', { configurable: true, value: 'Saved' })
    const querySelector = installFakePlaywright()

    expect(browserPreviewPageWaitMatch({ locator: 'css=button', ...conditions })).toEqual({
      kind: 'match',
      matched,
    })
    expect(querySelector).toHaveBeenCalledWith('css=button', document, false)
  })

  it('reports a locator the injected runtime refuses as an invalid selector', () => {
    installFakePlaywright()

    expect(browserPreviewPageClickPoint({ locator: 'role=button' })).toEqual({
      kind: 'invalid-selector',
      message: 'Error: Unsupported selector role=button',
    })
  })

  it('reports a locator in a document without the Playwright runtime as runtime-missing', () => {
    const missing = { kind: 'runtime-missing' }
    expect(browserPreviewPageScroll({ locator: 'css=div', deltaX: 0, deltaY: 1 })).toEqual(missing)
    expect(browserPreviewPageClickPoint({ locator: 'css=div' })).toEqual(missing)
    expect(browserPreviewPageType({ locator: 'css=div', text: 'x', clear: false })).toEqual(missing)
    expect(
      browserPreviewPageWaitMatch({ locator: 'css=div', text: null, urlIncludes: null }),
    ).toEqual(missing)
  })

  it('bounds the snapshot by the limits it is given', () => {
    document.title = 'Fixture'
    document.body.innerHTML = '<button id="one">One</button><button name="two">Two</button>'
    Object.defineProperty(document.body, 'innerText', { configurable: true, value: 'One Two' })
    for (const button of document.querySelectorAll('button')) {
      Object.assign(button, {
        getBoundingClientRect: () => ({ x: 1, y: 2, width: 30, height: 10 }),
      })
    }

    expect(
      browserPreviewPageSnapshot({ interactiveElements: 1, visibleTextLength: 3 }),
    ).toMatchObject({
      title: 'Fixture',
      visibleText: 'One',
      interactiveElements: [{ tag: 'button', selector: '#one', x: 1, y: 2, width: 30 }],
    })
  })
})
