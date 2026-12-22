import {
  createOpenWaggleExtensionUiStylesheet,
  type OpenWaggleExtensionMountContext,
  OPENWAGGLE_EXTENSION_UI_ATTRIBUTES as uiAttributes,
  OPENWAGGLE_EXTENSION_UI_CLASS_NAMES as ui,
  openWaggleExtensionClassName,
} from '@openwaggle/extension-sdk'
import {
  countNotebookNotes,
  NOTEBOOK_PROVIDER_ID,
  openNotebookDatabase,
  resetNotebook,
} from '../shared/notebook-database.ts'

function element<TTag extends keyof HTMLElementTagNameMap>(
  tagName: TTag,
  className: string,
  text = '',
) {
  const node = document.createElement(tagName)
  node.className = className
  node.textContent = text
  return node
}

function countText(count: number) {
  return count === 1 ? '1 note in the notebook.' : `${String(count)} notes in the notebook.`
}

function problemText(error: unknown) {
  return error instanceof Error ? error.message : 'The notebook database cannot be read.'
}

/**
 * The notebook's settings section, shown inline on the Memory page through the provider's
 * `settingsSectionId`: the note count and Reset notebook. It reads the database the main module
 * writes, through the same `sdk.sqlite` name, and after a reset it tells OpenWaggle through
 * `sdk.memory.notifyChanged`, which a frame has (it has no `registerProvider`).
 */
export async function mount(context: OpenWaggleExtensionMountContext) {
  const style = document.createElement('style')
  style.textContent = createOpenWaggleExtensionUiStylesheet({ theme: context.theme })
  const panel = element('section', openWaggleExtensionClassName(ui.root, ui.panel, ui.stack))
  const count = element('p', ui.text, 'Counting notes…')
  const status = element('p', ui.muted)
  status.setAttribute('role', 'status')
  const reset = element('button', ui.button, 'Reset notebook')
  reset.type = 'button'
  reset.setAttribute(uiAttributes.variant, 'secondary')
  reset.disabled = true
  panel.append(count, reset, status)
  context.root.append(style, panel)

  const sqlite = context.sdk.sqlite
  const opened =
    sqlite === undefined
      ? Promise.reject(new Error('This version of OpenWaggle has no extension SQLite.'))
      : openNotebookDatabase(sqlite)

  async function refresh() {
    const db = await opened
    count.textContent = countText(await countNotebookNotes(db))
    reset.disabled = false
  }

  reset.addEventListener('click', () => {
    reset.disabled = true
    status.textContent = ''
    opened
      .then((db) => resetNotebook(db))
      .then(() => context.sdk.memory.notifyChanged(NOTEBOOK_PROVIDER_ID))
      .then(() => refresh())
      .then(() => {
        status.textContent = 'Notebook reset. Its notes are gone from Memory.'
      })
      .catch((error: unknown) => {
        status.textContent = problemText(error)
        reset.disabled = false
      })
  })

  await refresh().catch((error: unknown) => {
    count.textContent = problemText(error)
  })

  // Closing this handle leaves the main module's own handle on the database working.
  return () => {
    style.remove()
    panel.remove()
    opened.then((db) => db.close()).catch(() => undefined)
  }
}
