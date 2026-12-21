// Copy buttons for the extensions page's install lines. Without the Clipboard API (an insecure
// origin or an old browser) the lines stay plain text to select by hand.

const COPY_LABEL = 'Copy'
const COPIED_LABEL = 'Copied'
const COPY_FAILED_LABEL = 'Copy failed'
const COPY_RESET_MS = 2000
const COPY_BUTTON_CLASS =
  'shrink-0 rounded-md border border-border-light px-2 py-1 text-xs font-medium text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary'

/** Adds a Copy button after each `[data-copy]` code in `root` that has none yet. */
export function addCopyButtons(
  root: ParentNode,
  clipboard: Pick<Clipboard, 'writeText'> | undefined,
) {
  if (!clipboard) return
  for (const code of root.querySelectorAll<HTMLElement>('[data-copy]')) {
    if (code.nextElementSibling?.matches('[data-copy-button]')) continue
    const button = code.ownerDocument.createElement('button')
    button.type = 'button'
    button.dataset.copyButton = ''
    button.className = COPY_BUTTON_CLASS
    button.textContent = COPY_LABEL
    button.setAttribute('aria-label', `Copy ${code.dataset.copy ?? 'text'}`)
    let reset: ReturnType<typeof setTimeout> | undefined
    const show = (label: string) => {
      button.textContent = label
      clearTimeout(reset)
      reset = setTimeout(() => {
        button.textContent = COPY_LABEL
      }, COPY_RESET_MS)
    }
    button.addEventListener('click', () => {
      void Promise.resolve()
        .then(() => clipboard.writeText(code.textContent))
        .then(
          () => show(COPIED_LABEL),
          () => show(COPY_FAILED_LABEL),
        )
    })
    code.after(button)
  }
}
