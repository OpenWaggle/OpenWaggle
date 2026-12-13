import { vi } from 'vitest'

/**
 * Makes the next focus read as a mouse press's: jsdom counts every focus as `:focus-visible`, as a
 * browser does only for the keyboard's. It shadows `matches` on HTMLElement's prototype, so the
 * element's own `Element.prototype.matches` answers every other selector. Undone by
 * `vi.restoreAllMocks()`.
 */
export function focusVisibleOnlyFromTheKeyboard() {
  vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function exceptFocusVisible(
    this: HTMLElement,
    selector: string,
  ) {
    return selector === ':focus-visible' ? false : Element.prototype.matches.call(this, selector)
  })
}
