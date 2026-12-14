import { SessionId } from '@shared/types/brand'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangedFilesCardStore } from '../../state/changed-files-card-store'
import { ChangedFilesCard } from '../ChangedFilesCard'

const mockListTurnDiffFiles = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({
  api: { listTurnDiffFiles: mockListTurnDiffFiles },
}))

const TURN = {
  turnId: 'turn-1',
  turnIndex: 0,
  createdAt: 1000,
  startedAt: 0,
  insertions: 9,
  deletions: 1,
  anchorNodeId: 'anchor-1',
}

beforeEach(() => {
  useChangedFilesCardStore.setState({ expandedByCardKey: {} })
  mockListTurnDiffFiles.mockResolvedValue({
    'turn-1': [
      { path: 'assets/logo.png', additions: 0, deletions: 0, binary: true },
      { path: 'src/a.ts', additions: 9, deletions: 1 },
    ],
  })
})

describe('a binary file in the changed-files card', () => {
  /*
   * A binary file has no lines to count: its row in the card had nothing in place of the counts,
   * where the Changes panel says "Binary".
   */
  it('says Binary in place of its counts, and the card counts only the lines of the rest', async () => {
    render(
      <ChangedFilesCard
        sessionId={SessionId('session-1')}
        turn={TURN}
        isLatestTurn
        anchorMessageId="anchor-1"
        onOpenTurnDiff={vi.fn()}
      />,
    )

    const binaryRow = await screen.findByTitle('assets/logo.png')
    expect(binaryRow).toHaveTextContent(/^logo\.pngBinary$/)
    expect(screen.getByTitle('src/a.ts')).toHaveTextContent('+9-1')
    expect(screen.getByRole('button', { name: /2 changed files/ })).toHaveTextContent(
      '9 additions, 1 deletion',
    )
  })

  // QA round 17: the card's rows and header wrote "+1 -0" where the navigator writes "+1".
  it('leaves out a side without lines, in a row and in the header', async () => {
    mockListTurnDiffFiles.mockResolvedValue({
      'turn-1': [
        { path: 'src/new.ts', additions: 9, deletions: 0 },
        { path: 'src/gone.ts', additions: 0, deletions: 2 },
      ],
    })
    render(
      <ChangedFilesCard
        sessionId={SessionId('session-1')}
        turn={{ ...TURN, insertions: 9, deletions: 0 }}
        isLatestTurn
        anchorMessageId="anchor-1"
        onOpenTurnDiff={vi.fn()}
      />,
    )

    expect(await screen.findByTitle('src/new.ts')).toHaveTextContent(
      /^new\.ts9 additions, 0 deletions\+9$/,
    )
    expect(screen.getByTitle('src/gone.ts')).toHaveTextContent(
      /^gone\.ts0 additions, 2 deletions-2$/,
    )
    expect(screen.getByRole('button', { name: /2 changed files/ })).not.toHaveTextContent('-0')
  })
})
