import { SessionId } from '@shared/types/brand'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import { parseTurnDiffFilesFromUnifiedDiff } from '@shared/utils/turn-diff-parse'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangedFilesCardStore } from '../../state/changed-files-card-store'
import { ChangedFilesCard } from '../ChangedFilesCard'

const mockGetTurnDiffFiles = vi.hoisted(() => vi.fn())
const mockListTurnDiffFiles = vi.hoisted(() =>
  // Cards read their files through the batched list; each turn answers as the mock does.
  vi.fn(async (sessionId: string, turnIds: readonly string[]) =>
    Object.fromEntries(
      await Promise.all(
        turnIds.map(async (turnId) => [turnId, await mockGetTurnDiffFiles(sessionId, turnId)]),
      ),
    ),
  ),
)

vi.mock('@/shared/lib/ipc', () => ({
  api: { listTurnDiffFiles: mockListTurnDiffFiles },
}))

vi.mock('@/shared/lib/logger', () => ({
  createRendererLogger: () => ({ warn: vi.fn() }),
}))

/** `link.txt` replaced by a symlink, as Git prints it, and one other file. */
const TYPE_CHANGE_DIFF = [
  'diff --git a/link.txt b/link.txt',
  'deleted file mode 100644',
  '--- a/link.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-hello',
  'diff --git a/link.txt b/link.txt',
  'new file mode 120000',
  '--- /dev/null',
  '+++ b/link.txt',
  '@@ -0,0 +1 @@',
  '+target.txt',
  '\\ No newline at end of file',
  'diff --git a/other.txt b/other.txt',
  '--- a/other.txt',
  '+++ b/other.txt',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  '',
].join('\n')

function turn(overrides: Partial<TurnCheckpointSummary> = {}) {
  return {
    turnId: 'turn-1',
    turnIndex: 0,
    createdAt: 1000,
    startedAt: 0,
    insertions: 60,
    deletions: 12,
    anchorNodeId: 'anchor-1',
    ...overrides,
  } satisfies TurnCheckpointSummary
}

beforeEach(() => {
  mockGetTurnDiffFiles.mockResolvedValue([{ path: 'src/a.ts', additions: 9, deletions: 1 }])
  useChangedFilesCardStore.setState({ expandedByCardKey: {} })
})

function renderCard(overrides: Partial<Parameters<typeof ChangedFilesCard>[0]> = {}) {
  const onOpenTurnDiff = vi.fn()
  render(
    <ChangedFilesCard
      sessionId={SessionId('session-1')}
      turn={turn()}
      isLatestTurn
      anchorMessageId="anchor-1"
      onOpenTurnDiff={onOpenTurnDiff}
      {...overrides}
    />,
  )
  return onOpenTurnDiff
}

describe('ChangedFilesCard', () => {
  it('reads the files of every card mounted together in one call (B5)', async () => {
    mockListTurnDiffFiles.mockClear()
    render(
      <>
        <ChangedFilesCard
          sessionId={SessionId('session-1')}
          turn={turn({ turnId: 'turn-a' })}
          isLatestTurn={false}
          anchorMessageId="anchor-a"
          onOpenTurnDiff={vi.fn()}
        />
        <ChangedFilesCard
          sessionId={SessionId('session-1')}
          turn={turn({ turnId: 'turn-b' })}
          isLatestTurn
          anchorMessageId="anchor-b"
          onOpenTurnDiff={vi.fn()}
        />
      </>,
    )

    await waitFor(() => expect(screen.getAllByTestId('changed-files-card')).toHaveLength(2))
    expect(mockListTurnDiffFiles).toHaveBeenCalledTimes(1)
    expect(mockListTurnDiffFiles).toHaveBeenCalledWith(SessionId('session-1'), ['turn-a', 'turn-b'])
  })

  it('auto-expands the latest small turn to show every file row', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([
      { path: 'src/a.ts', additions: 30, deletions: 6 },
      { path: 'docs/readme.md', additions: 30, deletions: 6 },
    ])
    renderCard()

    await waitFor(() => expect(screen.getByTestId('changed-files-card')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^a\.ts/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^readme\.md/ })).toBeInTheDocument()
  })

  it('renders the T3-style header with count, total diff stat, and an Open diff action', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([
      { path: 'src/a.ts', additions: 30, deletions: 6 },
      { path: 'docs/readme.md', additions: 30, deletions: 6 },
    ])
    const onOpenTurnDiff = renderCard()

    await waitFor(() => expect(screen.getByText('2 changed files')).toBeInTheDocument())
    expect(screen.getByText('60 additions, 12 deletions')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open diff' }))
    expect(onOpenTurnDiff).toHaveBeenCalledWith('anchor-1', 'src/a.ts')
  })

  /*
   * Main reads a card's files from the Turn's stored diff (`parseTurnDiffFilesFromUnifiedDiff`).
   * Git prints a file whose type changed as two sections, so the card listed it twice, under one
   * React key, and said "3 changed files" where the Turns tab listed 2.
   */
  it('counts a file whose type changed once, with both of its sides', async () => {
    mockGetTurnDiffFiles.mockResolvedValue(parseTurnDiffFilesFromUnifiedDiff(TYPE_CHANGE_DIFF))
    renderCard({ turn: turn({ insertions: 2, deletions: 2 }) })

    await waitFor(() => expect(screen.getByText('2 changed files')).toBeInTheDocument())
    const rows = screen.getAllByRole('button', { name: /^link\.txt/ })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent(/\+1.*1/u)
  })

  it('groups expanded rows under directory rows that toggle their subtree', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([
      { path: 'src/a.ts', additions: 30, deletions: 6 },
      { path: 'src/b.ts', additions: 10, deletions: 2 },
    ])
    renderCard({ isLatestTurn: false })

    const header = await screen.findByRole('button', { name: /changed files/ })
    fireEvent.click(header)

    const srcDir = screen.getByRole('button', { name: /^src/ })
    expect(screen.getByRole('button', { name: /^a\.ts/ })).toBeInTheDocument()
    fireEvent.click(srcDir)
    expect(screen.queryByRole('button', { name: /^a\.ts/ })).not.toBeInTheDocument()
    fireEvent.click(srcDir)
    expect(screen.getByRole('button', { name: /^a\.ts/ })).toBeInTheDocument()
  })

  it('collapses big latest turns to the scope preview with a Show all button', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([
      { path: 'src/a.ts', additions: 90, deletions: 40 },
      { path: 'src/b.ts', additions: 90, deletions: 40 },
      { path: 'src/c.ts', additions: 90, deletions: 40 },
      { path: 'docs/readme.md', additions: 90, deletions: 40 },
    ])
    renderCard({ isLatestTurn: true })

    await waitFor(() => expect(screen.getByTestId('changed-files-card')).toBeInTheDocument())
    expect(screen.getByText('Show all 4 files')).toBeInTheDocument()
    // Preview chips are visible, full rows are not.
    expect(screen.getByTitle('src/a.ts')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'src/c.ts' })).not.toBeInTheDocument()
  })

  it('renders older turns collapsed to the header only', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([
      { path: 'src/a.ts', additions: 30, deletions: 6 },
      { path: 'docs/readme.md', additions: 30, deletions: 6 },
    ])
    renderCard({ isLatestTurn: false })

    await waitFor(() => expect(screen.getByTestId('changed-files-card')).toBeInTheDocument())
    expect(screen.queryByText(/Show all/)).not.toBeInTheDocument()
    expect(screen.queryByTitle('src/a.ts')).not.toBeInTheDocument()
  })

  it('renders nothing when the turn has no files', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([])
    renderCard()

    await waitFor(() => expect(mockGetTurnDiffFiles).toHaveBeenCalled())
    expect(screen.queryByTestId('changed-files-card')).not.toBeInTheDocument()
  })

  it('opens the turn diff focused on the clicked file', async () => {
    mockGetTurnDiffFiles.mockResolvedValue([{ path: 'src/a.ts', additions: 3, deletions: 1 }])
    const onOpenTurnDiff = renderCard()

    const fileRow = await screen.findByRole('button', { name: /^a\.ts/ })
    fireEvent.click(fileRow)

    expect(onOpenTurnDiff).toHaveBeenCalledWith('anchor-1', 'src/a.ts')
  })

  it('renders nothing and recovers when the summary fetch fails', async () => {
    mockGetTurnDiffFiles.mockRejectedValue(new Error('db closed'))
    renderCard()

    await waitFor(() => expect(mockGetTurnDiffFiles).toHaveBeenCalled())
    expect(screen.queryByTestId('changed-files-card')).not.toBeInTheDocument()
  })
})
