import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { file, host, ok, patch, readsOf, resetHost } from './code-tab-host'
import { renderTab, tabProps } from './code-tab.test-harness'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: (await import('./code-tab-host')).readChangeRequest,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

vi.mock('@/features/diff-panel/components', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DiffCodeView: (await import('./code-tab-host')).StubDiffCodeView,
}))

const README = file('README.md')
const APP = file('src/app.ts', 'modified', [2, 1])
const NEW = file('src/new.ts', 'added', [3, 0])

beforeEach(() => {
  resetHost()
  host.pages.set(null, ok({ files: [README, APP, NEW], nextCursor: null }))
  for (const entry of [README, APP, NEW]) host.patches.set(entry.path, patch(entry.path))
})

function heading() {
  return screen.getByRole('heading', { level: 3 })
}

describe('Code tab', () => {
  it('lists the files and opens the first in tree order, read only', async () => {
    renderTab()

    // A folder comes before a file, as the tree lists them: src/app.ts, not README.md.
    await waitFor(() => expect(heading()).toHaveTextContent('src/app.ts'))
    expect(await screen.findByTestId('diff')).toHaveTextContent(
      'diff --git a/src/app.ts b/src/app.ts --- a/src/app.ts +++ b/src/app.ts @@ -1 +1 @@ -old +new',
    )
    expect(screen.getByTestId('diff')).toHaveAttribute('data-line-selection', 'false')
    expect(screen.getByText('3 files')).toBeInTheDocument()
    expect(within(screen.getByRole('tree')).getByText('README.md')).toBeInTheDocument()
  })

  it('reads the patch of the file the person opens, with its added header', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findByTestId('diff')

    await user.click(screen.getByText('new.ts'))

    await waitFor(() => expect(heading()).toHaveTextContent('src/new.ts'))
    expect(await screen.findByTestId('diff')).toHaveTextContent(
      'new file mode 100644 --- /dev/null +++ b/src/new.ts',
    )
    expect(screen.getByText('Added')).toBeInTheDocument()
    expect(readsOf('patch')).toEqual(['src/app.ts', 'src/new.ts'])
  })

  it('hides the page list with a pressed toggle', async () => {
    const user = userEvent.setup()
    const { props, rerenderTab } = renderTab()
    const toggle = screen.getByRole('button', { name: 'Hide list' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')

    await user.click(toggle)
    rerenderTab({ listHidden: true })

    expect(props.onToggleList).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Hide list' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Hide list' })).toHaveAttribute('title', 'Show list')
  })

  it('offers no list toggle where the list cannot sit beside the detail', async () => {
    renderTab({ onToggleList: null })

    expect(await screen.findByTestId('diff')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hide list' })).not.toBeInTheDocument()
  })

  it('says a request with no changed files changes none', async () => {
    host.pages.set(null, ok({ files: [], nextCursor: null }))
    renderTab()

    expect(await screen.findByText('This pull request changes no files.')).toBeInTheDocument()
  })

  it('offers Try again when a patch cannot be read, and reads it again', async () => {
    const user = userEvent.setup()
    host.patches.set(APP.path, { ok: false, code: 'unknown', message: 'Bad gateway' })
    renderTab()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not read the changes of app.ts.',
    )
    expect(screen.getByText('Bad gateway')).toBeInTheDocument()
    host.patches.set(APP.path, patch(APP.path))
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByTestId('diff')).toBeInTheDocument()
  })

  it('reads the Viewed marks from the host, and none where the host keeps none', async () => {
    host.viewed = ok({ files: [{ path: APP.path, viewed: true }], truncated: false })
    const { unmount } = renderTab()

    await waitFor(() =>
      expect(
        within(heading().parentElement ?? document.body).getByText('Viewed'),
      ).toBeInTheDocument(),
    )
    expect(screen.getByText('· 1 viewed')).toBeInTheDocument()
    unmount()

    resetHost()
    host.pages.set(null, ok({ files: [APP], nextCursor: null }))
    host.patches.set(APP.path, patch(APP.path))
    renderTab({ capabilities: { ...tabProps().capabilities, viewedFilesOnHost: false } })
    await screen.findByTestId('diff')

    // Hosts without viewedFilesOnHost persist Viewed locally without issuing host viewed-files reads.
    expect(within(heading().parentElement ?? document.body).getByText('Viewed')).toBeInTheDocument()
    expect(readsOf('viewed-files')).toEqual([])
  })

  it('filters the tree and moves into it with the arrow key', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findByTestId('diff')

    await user.type(screen.getByRole('textbox', { name: 'Filter files' }), 'read')

    expect(screen.getByText('1 file matches.')).toBeInTheDocument()
    expect(within(screen.getByRole('tree')).queryByText('app.ts')).not.toBeInTheDocument()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toHaveTextContent('README.md')

    await user.clear(screen.getByRole('textbox', { name: 'Filter files' }))
    await user.type(screen.getByRole('textbox', { name: 'Filter files' }), 'zzz')
    expect(screen.getByText('No files match “zzz”.')).toBeInTheDocument()
  })
})
