import { onTestFinished, vi } from 'vitest'

/**
 * jsdom has no `showModal()`. This stand-in also runs the part of the native dialog focusing steps
 * that matters to command dialogs: focus moves to the first focusable descendant, so a test catches
 * a dialog whose pointer-only controls would take focus from its search field in Chromium.
 */
export function installModalDialogStub() {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
    this.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]',
    )?.focus()
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
  }
}

/**
 * Chromium opens a `ModalDialog` with `showModal()`, and jsdom opens no dialog modally: `:modal`
 * matches every open dialog until the test ends.
 */
export function matchOpenDialogsAsModal() {
  const modal = vi.spyOn(HTMLDialogElement.prototype, 'matches').mockImplementation(function (
    this: HTMLDialogElement,
    selector: string,
  ) {
    return selector === ':modal' ? this.open : Element.prototype.matches.call(this, selector)
  })
  onTestFinished(() => modal.mockRestore())
}
