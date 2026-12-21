import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiffScopeTabs } from '../DiffScopeTabs'

const BASE_REF_CONTROL = {
  current: null,
  choices: [],
  choicesLoaded: true,
  resolvedAutomatic: null,
  fellBackToWorkingTree: false,
  onChange: vi.fn(),
}

describe('turn picker', () => {
  /*
   * A turn that changed only a binary file, a file mode or a name added and removed no line, and
   * read "(+0 −0)", while the chat card of the same turn shows no total and the navigator no
   * counts for such a file.
   */
  it('names a turn without added or removed lines without counts, and counts the rest', () => {
    render(
      <DiffScopeTabs
        selection={{ kind: 'turn', turnId: 'turn-2', filePath: null, revealRequestId: 0 }}
        baseRefControl={BASE_REF_CONTROL}
        turns={[
          { turnId: 'turn-1', turnIndex: 0, createdAt: 1, insertions: 3, deletions: 1 },
          { turnId: 'turn-2', turnIndex: 1, createdAt: 2, insertions: 0, deletions: 0 },
        ]}
        onSelectScope={vi.fn()}
        onSelectTurn={vi.fn()}
      />,
    )

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Turn 1 (+3 -1)',
      'Turn 2',
    ])
  })

  // One rule everywhere: whenever any line changed, both sides appear ("+5 -0", "+0 -2").
  it('shows both sides when only one side has lines', () => {
    render(
      <DiffScopeTabs
        selection={{ kind: 'turn', turnId: 'turn-1', filePath: null, revealRequestId: 0 }}
        baseRefControl={BASE_REF_CONTROL}
        turns={[
          { turnId: 'turn-1', turnIndex: 0, createdAt: 1, insertions: 5, deletions: 0 },
          { turnId: 'turn-2', turnIndex: 1, createdAt: 2, insertions: 0, deletions: 2 },
        ]}
        onSelectScope={vi.fn()}
        onSelectTurn={vi.fn()}
      />,
    )

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Turn 1 (+5 -0)',
      'Turn 2 (+0 -2)',
    ])
  })
})
