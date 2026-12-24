import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { file, headsOf, host, ok, patch, readsOf, REQUEST_URL, resetHost } from './code-tab-host'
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

beforeEach(() => resetHost())

function heading() {
  return screen.getByRole('heading', { level: 3 })
}

describe('Code tab rows', () => {
  it.each([
    {
      name: 'a binary file',
      entry: file('logo.png', 'added', [0, 0]),
      text: 'A binary file. GitHub shows no lines for it.',
    },
    {
      name: 'a file too large to show',
      entry: file('data.json', 'modified', [9000, 12]),
      text: 'The changes of this file are too large for GitHub to send.',
    },
    {
      name: 'a rename without edits',
      entry: file('src/new.ts', 'renamed', [0, 0], 'src/old.ts'),
      text: 'Renamed from src/old.ts without changes.',
    },
  ])('says why $name shows no lines', async ({ entry, text }) => {
    host.pages.set(null, ok({ files: [entry], nextCursor: null }))
    host.patches.set(entry.path, patch(entry.path, '', true))
    renderTab()

    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByTestId('diff')).not.toBeInTheDocument()
    if (entry.previousPath !== null) {
      expect(heading()).toHaveTextContent(`${entry.previousPath} → ${entry.path}`)
    }
  })

  it('opens a withheld file on the host, at its place in the diff', async () => {
    const user = userEvent.setup()
    const logo = file('logo.png', 'added', [0, 0])
    host.pages.set(null, ok({ files: [logo], nextCursor: null }))
    host.patches.set(logo.path, patch(logo.path, '', true))
    const { props } = renderTab()

    await user.click(await screen.findByRole('button', { name: 'Open on GitHub' }))

    // GitHub anchors a file in a pull request's diff by the SHA-256 of its path (`shasum -a 256`).
    const anchor = 'ab211233b6576dbb0f8b5826447eeac61e2a833a99ac5d788fbc1a174c3c6ce5'
    await waitFor(() =>
      expect(props.onOpenLink).toHaveBeenCalledWith(`${REQUEST_URL}/files#diff-${anchor}`),
    )
  })
})

describe('Code tab paging', () => {
  it('counts the files read of all, and reads the next page at the end of the tree', async () => {
    const user = userEvent.setup()
    host.pages.set(null, ok({ files: [file('a.ts'), file('b.ts')], nextCursor: '2' }))
    host.pages.set('2', ok({ files: [file('c.ts')], nextCursor: null }))
    for (const path of ['a.ts', 'b.ts', 'c.ts']) host.patches.set(path, patch(path))
    renderTab({ changedFiles: 3 })

    expect(await screen.findByText('2 of 3 files')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load more files' }))

    expect(await screen.findByText('3 files')).toBeInTheDocument()
    expect(screen.getByText('c.ts')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
    expect(readsOf('files')).toEqual([null, '2'])
  })
})

describe('Code tab pinned head', () => {
  it('keeps what it read when the head moves, and reads again on Load new commits', async () => {
    const user = userEvent.setup()
    const first = file('a.ts')
    const second = file('b.ts')
    host.pages.set(null, ok({ files: [first, second], nextCursor: null }))
    host.patches.set(first.path, patch(first.path, '@@ -1 +1 @@\n-one\n+two'))
    host.patches.set(second.path, patch(second.path))
    const { rerenderTab } = renderTab({ headCommit: 'aaaaaaaaaa' })
    expect(await screen.findByTestId('diff')).toHaveTextContent('+two')

    host.patches.set(first.path, patch(first.path, '@@ -1 +1 @@\n-one\n+three'))
    rerenderTab({ headCommit: 'bbbbbbbbbb' })

    expect(screen.getByText(/This pull request has new commits\./u)).toHaveTextContent(
      'This pull request has new commits. Showing aaaaaaa.',
    )
    expect(screen.getByTestId('diff')).toHaveTextContent('+two')
    await user.click(screen.getByText('b.ts'))
    expect(
      screen.getByText(
        'This file was not read before the new commits arrived. Load them to read it.',
      ),
    ).toBeInTheDocument()
    expect(readsOf('patch')).toEqual(['a.ts'])

    // The banner's button comes first; the file pane offers the same.
    const [bannerButton] = screen.getAllByRole('button', { name: 'Load new commits' })
    if (bannerButton === undefined) throw new Error('expected the banner to offer Load new commits')
    await user.click(bannerButton)

    await waitFor(() => expect(screen.queryByText(/has new commits/u)).not.toBeInTheDocument())
    expect(await screen.findByTestId('diff')).toBeInTheDocument()
    expect(heading()).toHaveTextContent('b.ts')
    expect(readsOf('files')).toEqual([null, null])
    expect(document.activeElement).toHaveAttribute('aria-label', 'Changed files')
  })

  // Checked against `atCommit && moved && reads.pin !== null` in use-pinned-code-reads.ts.
  it('reads a file not read before at the pinned head where the host reads at a commit', async () => {
    const user = userEvent.setup()
    const first = file('a.ts')
    const second = file('b.ts')
    host.pages.set(null, ok({ files: [first, second], nextCursor: null }))
    host.patches.set(first.path, patch(first.path))
    host.patches.set(second.path, patch(second.path, '@@ -1 +1 @@\n-old\n+at the pin'))
    const { rerenderTab, props } = renderTab({
      headCommit: 'aaaaaaaaaa',
      capabilities: { ...tabProps().capabilities, diffAtCommit: true },
    })
    await screen.findByTestId('diff')
    rerenderTab({ headCommit: 'bbbbbbbbbb', capabilities: props.capabilities })
    await user.click(screen.getByText('b.ts'))

    expect(await screen.findByText(/at the pin/u)).toBeInTheDocument()
    expect(readsOf('patch')).toEqual(['a.ts', 'b.ts'])
    // Read at the current head while it was the pin; at the pin, by name, once the head moved.
    expect(headsOf('patch')).toEqual([null, 'aaaaaaaaaa'])
    expect(headsOf('files')).toEqual([null])
  })

  it('says "merge request" on GitLab', async () => {
    host.pages.set(null, ok({ files: [file('a.ts')], nextCursor: null }))
    host.patches.set('a.ts', patch('a.ts'))
    const { rerenderTab } = renderTab({
      url: 'https://gitlab.com/g/p/-/merge_requests/3',
      provider: 'gitlab',
    })
    await screen.findByTestId('diff')

    rerenderTab({
      url: 'https://gitlab.com/g/p/-/merge_requests/3',
      provider: 'gitlab',
      headCommit: 'cc',
    })

    expect(screen.getByText(/This merge request has new commits\./u)).toBeInTheDocument()
  })
})
