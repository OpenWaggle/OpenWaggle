import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { file, headsOf, host, ok, patch, readsOf, REQUEST_URL, resetHost } from './code-tab-host'
import { renderTab, tabProps } from './code-tab.test-harness'

/*
 * The Code tab's file list past its first page (issue #702, story 43): every file is reachable
 * while the head stays at the pin, and a list that stops short of the request's files says so
 * where it ends and in the toolbar. Each test names the production line it was checked against.
 */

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

const AT_COMMIT = { ...tabProps().capabilities, diffAtCommit: true }
const [A, B, C] = [file('a.ts'), file('b.ts'), file('c.ts')]

beforeEach(() => {
  resetHost()
  for (const entry of [A, B, C]) host.patches.set(entry.path, patch(entry.path))
})

function listEnd() {
  return screen.getByRole('note')
}

describe('Code tab file pages', () => {
  // Checked against `atCommit && moved && reads.pin !== null` in use-pinned-code-reads.ts.
  it('pages every file while the head stays put, also where the host reads at a commit', async () => {
    host.pages.set(null, ok({ files: [A, B], nextCursor: '2' }))
    host.pages.set('2', ok({ files: [C], nextCursor: null }))
    renderTab({ capabilities: AT_COMMIT, changedFiles: 3 })

    await userEvent.click(await screen.findByRole('button', { name: 'Load more files' }))

    expect(await screen.findByText('c.ts')).toBeInTheDocument()
    expect(readsOf('files')).toEqual([null, '2'])
    expect(headsOf('files')).toEqual([null, null])
    expect(screen.queryByRole('note')).toBeNull()
  })

  // Checked against `lastPage.nextCursor === null ? 'host-limit'` in use-pinned-code-reads.ts.
  it('says the host lists no more, where the list ends and in the toolbar, with a way out', async () => {
    host.pages.set(null, ok({ files: [A, B], nextCursor: null }))
    const { props } = renderTab({ changedFiles: 3 })

    expect(await screen.findByText('Only 2 of 3 files listed')).toBeInTheDocument()
    expect(listEnd()).toHaveTextContent(
      'GitHub lists only the first 2 files, so 1 more file is not listed here.',
    )
    const seeAll = screen.getAllByRole('button', { name: 'See all files on GitHub' })
    expect(seeAll).toHaveLength(2)
    expect(seeAll).toContain(within(listEnd()).getByRole('button'))
    for (const button of seeAll) await userEvent.click(button)

    expect(vi.mocked(props.onOpenLink).mock.calls).toEqual([
      [`${REQUEST_URL}/files`],
      [`${REQUEST_URL}/files`],
    ])
  })

  // Checked against `const more = cursor !== null && !moved` in use-pinned-code-reads.ts.
  it('pages no further once the head moved, and says the rest waits for the new commits', async () => {
    host.pages.set(null, ok({ files: [A, B], nextCursor: '2' }))
    const { rerenderTab } = renderTab({ changedFiles: 3 })
    expect(await screen.findByRole('button', { name: 'Load more files' })).toBeInTheDocument()

    rerenderTab({ headCommit: 'bbbbbbbbbb', changedFiles: 3 })

    expect(screen.queryByRole('button', { name: 'Load more files' })).toBeNull()
    expect(listEnd()).toHaveTextContent(
      'This pull request has new commits, so 1 more file is not listed here until you load them.',
    )
    expect(readsOf('files')).toEqual([null])
  })

  // Checked against `moved ? 'moved'` before `'host-limit'` in use-pinned-code-reads.ts.
  it('blames the new commits, not the host, for a file a push added to a list read in full', async () => {
    host.pages.set(null, ok({ files: [A, B], nextCursor: null }))
    const { rerenderTab } = renderTab({ changedFiles: 2 })
    expect(await screen.findByText('b.ts')).toBeInTheDocument()

    rerenderTab({ headCommit: 'bbbbbbbbbb', changedFiles: 3 })

    expect(listEnd()).toHaveTextContent(
      'This pull request has new commits, so 1 more file is not listed here until you load them.',
    )
    expect(screen.queryByText(/GitHub lists only/u)).toBeNull()
    // Read at the new head, the host still lists two: that limit is the host's.
    await userEvent.click(screen.getByRole('button', { name: 'Load new commits' }))
    expect(await screen.findByText(/GitHub lists only the first 2 files/u)).toBeInTheDocument()
  })

  // Checked against `reads.listedAtCommit || (count === 0 && at !== undefined)`.
  it('says GitHub compares only its first files where the list was read at the pin', async () => {
    host.pages.set(null, ok({ files: [A, B], nextCursor: null }))
    const { rerenderTab } = renderTab({ capabilities: AT_COMMIT, changedFiles: 3 })
    // The head moves before the first page answers: the list is read at the pin.
    rerenderTab({ headCommit: 'bbbbbbbbbb', capabilities: AT_COMMIT, changedFiles: 3 })

    expect(await screen.findByRole('note')).toHaveTextContent(
      'GitHub compares only the first 2 files at a commit, so 1 more file is not listed here.',
    )
    expect(headsOf('files').at(-1)).toBe('aaaaaaaaaa')
  })
})
