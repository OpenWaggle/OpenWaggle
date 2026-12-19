/**
 * Functions the browser preview's automation runs in the page, through CDP `Runtime.callFunctionOn`
 * (`callBrowserPreviewPageFunction`): Chromium receives each function's own text and its input as
 * a JSON argument, so no value is ever written into code.
 *
 * Each function runs in the page, not here, so it must be self-contained: it may use its
 * parameters, its own locals and the page's globals, and nothing else from this process. This
 * module therefore imports nothing and declares only types and exported functions, none of which
 * calls another; `browser-preview-page-functions-self-contained.unit.test.ts` checks that. The
 * main process decodes what each returns (`browser-preview-automation-page-results.ts`).
 */
/** The part of Playwright's in-page InjectedScript the page functions use. */
interface PlaywrightInjectedScript {
  parseSelector(selector: string): unknown
  querySelector(selector: unknown, root: Node, strict: boolean): Element | null
  elementState(element: Element, state: 'visible' | 'enabled'): { readonly matches: boolean }
}

/** The page-side input of each function, passed as data. */
export interface BrowserPreviewSnapshotPageInput {
  readonly interactiveElements: number
  readonly visibleTextLength: number
}

export interface BrowserPreviewTypePageInput {
  readonly locator: string | null
  readonly text: string
  readonly clear: boolean
}

export interface BrowserPreviewScrollPageInput {
  readonly locator: string | null
  readonly deltaX: number
  readonly deltaY: number
}

export interface BrowserPreviewWaitPageInput {
  readonly locator: string | null
  readonly text: string | null
  readonly urlIncludes: string | null
}

/*
 * A function that targets a locator answers `{ kind: 'runtime-missing' }` when the document has no
 * InjectedScript: Playwright was installed in a document a navigation has since replaced, so the
 * caller treats it as a document change (`BrowserPreviewAutomationDocumentChangedError`), not as
 * a bad locator.
 */
declare global {
  /** Playwright's InjectedScript, which `installBrowserPreviewPlaywrightInjectedScript` sets
   * (`browser-preview-playwright-page-functions.ts`). */
  var __openWagglePlaywrightInjected: PlaywrightInjectedScript | undefined
}

export function browserPreviewPageViewport() {
  return { width: window.innerWidth, height: window.innerHeight }
}

export function browserPreviewPageSnapshot(input: BrowserPreviewSnapshotPageInput) {
  const MAX_NAME_LENGTH = 512
  const MAX_SELECTOR_DEPTH = 8
  const selectorFor = (element: Element) => {
    if (element.id) return `#${CSS.escape(element.id)}`
    for (const attribute of ['data-testid', 'name']) {
      const value = element.getAttribute(attribute)
      if (value) return `${element.tagName.toLowerCase()}[${attribute}=${JSON.stringify(value)}]`
    }
    const parts: string[] = []
    let current: Element | null = element
    while (current !== null && parts.length < MAX_SELECTOR_DEPTH) {
      const node: Element = current
      const parent = node.parentElement
      const siblings = parent
        ? Array.from(parent.children).filter((child) => child.tagName === node.tagName)
        : []
      const base = node.tagName.toLowerCase()
      parts.unshift(
        siblings.length > 1 ? `${base}:nth-of-type(${String(siblings.indexOf(node) + 1)})` : base,
      )
      current = parent
    }
    return parts.join(' > ')
  }
  const visible = (element: Element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return (
      style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0
    )
  }
  const interactiveElements = Array.from(
    document.querySelectorAll('a[href],button,input,textarea,select,[role],[tabindex]'),
  )
    .filter(visible)
    .slice(0, input.interactiveElements)
    .map((element) => {
      const rect = element.getBoundingClientRect()
      const innerText = element instanceof HTMLElement ? element.innerText : ''
      return {
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute('role'),
        name: (
          element.getAttribute('aria-label') ||
          innerText ||
          element.getAttribute('name') ||
          ''
        ).slice(0, MAX_NAME_LENGTH),
        selector: selectorFor(element),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }
    })
  // A document without a body (an XML or SVG document) has no visible text.
  const body: HTMLElement | null = document.body
  return {
    url: location.href,
    title: document.title,
    loading: document.readyState !== 'complete',
    visibleText: (body?.innerText ?? '').slice(0, input.visibleTextLength),
    interactiveElements,
  }
}

export function browserPreviewPageClickPoint(input: { readonly locator: string }) {
  try {
    const injected = globalThis.__openWagglePlaywrightInjected
    if (injected === undefined) return { kind: 'runtime-missing' as const }
    const element = injected.querySelector(injected.parseSelector(input.locator), document, true)
    if (!element) return { kind: 'not-found' as const }
    if (
      !injected.elementState(element, 'visible').matches ||
      !injected.elementState(element, 'enabled').matches
    ) {
      return { kind: 'not-found' as const }
    }
    const HALF = 2
    element.scrollIntoView({ block: 'center', inline: 'center' })
    const rect = element.getBoundingClientRect()
    return {
      kind: 'point' as const,
      x: rect.left + rect.width / HALF,
      y: rect.top + rect.height / HALF,
    }
  } catch (error) {
    return { kind: 'invalid-selector' as const, message: String(error) }
  }
}

export function browserPreviewPageScroll(input: BrowserPreviewScrollPageInput) {
  try {
    let target: Element | Window | null = window
    if (input.locator !== null) {
      const injected = globalThis.__openWagglePlaywrightInjected
      if (injected === undefined) return { kind: 'runtime-missing' as const }
      target = injected.querySelector(injected.parseSelector(input.locator), document, true)
    }
    if (!target) return { kind: 'not-found' as const }
    target.scrollBy({ left: input.deltaX, top: input.deltaY, behavior: 'instant' })
    return { kind: 'ok' as const }
  } catch (error) {
    return { kind: 'invalid-selector' as const, message: String(error) }
  }
}

export function browserPreviewPageWaitMatch(input: BrowserPreviewWaitPageInput) {
  try {
    let selectorMatch = true
    if (input.locator !== null) {
      const injected = globalThis.__openWagglePlaywrightInjected
      if (injected === undefined) return { kind: 'runtime-missing' as const }
      const selector = injected.parseSelector(input.locator)
      selectorMatch = injected.querySelector(selector, document, false) !== null
    }
    const body: HTMLElement | null = document.body
    const textMatch = input.text === null || (body?.innerText ?? '').includes(input.text)
    const urlMatch = input.urlIncludes === null || location.href.includes(input.urlIncludes)
    return { kind: 'match' as const, matched: selectorMatch && textMatch && urlMatch }
  } catch (error) {
    return { kind: 'invalid-selector' as const, message: String(error) }
  }
}

/**
 * Types `input.text` into the located element, or the focused one: a text control through its
 * native value setter (so a framework's value tracking sees the change), contenteditable content
 * at its selection. Bubbling `input` and `change` events follow a change.
 */
export function browserPreviewPageType(input: BrowserPreviewTypePageInput) {
  const BLOCKED_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ])
  const setControlValue = (element: HTMLInputElement | HTMLTextAreaElement) => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
    if (!descriptor || typeof descriptor.set !== 'function') return false
    const currentValue = element.value
    const selectionStart = element.selectionStart ?? currentValue.length
    const selectionEnd = element.selectionEnd ?? selectionStart
    const nextValue = input.clear
      ? input.text
      : currentValue.slice(0, selectionStart) + input.text + currentValue.slice(selectionEnd)
    descriptor.set.call(element, nextValue)
    return element.value === nextValue
  }
  const insertEditableText = (element: Element) => {
    const selection = document.getSelection()
    let range: Range | null = null
    if (!input.clear && selection && selection.rangeCount > 0) {
      const selectedRange = selection.getRangeAt(0)
      const ancestor = selectedRange.commonAncestorContainer
      if (ancestor === element || element.contains(ancestor)) range = selectedRange
    }
    if (!range) {
      range = document.createRange()
      range.selectNodeContents(element)
      range.collapse(false)
    }
    range.deleteContents()
    const textNode = document.createTextNode(input.text)
    range.insertNode(textNode)
    const changed = element.contains(textNode) && textNode.data === input.text
    if (changed && selection) {
      range.setStartAfter(textNode)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    return changed
  }
  /** The element when it takes typed text: a text control or contenteditable, enabled. */
  const editableTarget = (element: Element) => {
    const control =
      element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement && !BLOCKED_INPUT_TYPES.has(element.type))
        ? element
        : null
    const editable = element instanceof HTMLElement && element.isContentEditable
    const disabled = 'disabled' in element && element.disabled === true
    const readOnly = 'readOnly' in element && element.readOnly === true
    if ((control === null && !editable) || disabled || readOnly) return null
    return element instanceof HTMLElement ? { element, control } : null
  }
  const editableText = (element: Element) => {
    if (input.clear) {
      element.replaceChildren()
      if (element.textContent !== '') return false
    }
    return input.text.length === 0 || insertEditableText(element)
  }
  try {
    let element: Element | null = document.activeElement
    if (input.locator !== null) {
      const injected = globalThis.__openWagglePlaywrightInjected
      if (injected === undefined) return { kind: 'runtime-missing' as const }
      element = injected.querySelector(injected.parseSelector(input.locator), document, true)
    }
    if (!element) return { kind: 'not-found' as const }
    const target = editableTarget(element)
    if (target === null) return { kind: 'not-editable' as const }
    const { element: editableElement, control } = target
    editableElement.focus()
    if (document.activeElement !== editableElement) return { kind: 'not-editable' as const }
    const shouldMutate = input.clear || input.text.length > 0
    try {
      let changed = true
      if (shouldMutate) {
        changed = control === null ? editableText(editableElement) : setControlValue(control)
      }
      if (!changed) return { kind: 'not-editable' as const }
      if (shouldMutate) {
        editableElement.dispatchEvent(new Event('input', { bubbles: true }))
        editableElement.dispatchEvent(new Event('change', { bubbles: true }))
      }
      return { kind: 'ok' as const }
    } catch {
      return { kind: 'not-editable' as const }
    }
  } catch (error) {
    return { kind: 'invalid-selector' as const, message: String(error) }
  }
}
