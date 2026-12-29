import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { preparationSummarySentence } from '../../lib/action-panel-changes'
import { type PreparationDraft, isDraftDirty } from '../../lib/action-panel-drafts'
import { PreparationDefinitionCard } from '../PreparationDefinitionCard'
import { PreparationOptionalRows } from '../action-panel/PreparationOptionalRows'

function makeSetupDraft(runInBackground?: boolean) {
  const baseDef = {
    id: 'setup-1',
    profileId: 'default',
    phase: 'setup' as const,
    invocation: { type: 'command' as const, command: 'bun install', directory: '.' },
    ...(runInBackground === undefined ? {} : { runInBackground }),
  }
  return {
    kind: 'preparation',
    base: baseDef,
    baseStorage: 'local',
    definition: baseDef,
    storage: 'local',
    source: 'command',
  } satisfies PreparationDraft
}

describe('Background setup timing UI and summary', () => {
  it('toggles runInBackground in PreparationOptionalRows and preserves explicit false cleanliness', () => {
    let draft: PreparationDraft = makeSetupDraft(false)
    const onChange = vi.fn((next: PreparationDraft) => {
      draft = next
    })
    const { rerender } = render(
      <PreparationOptionalRows draft={draft} sharedEdit={false} onChange={onChange} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /When should the agent start\?/i }))
    fireEvent.click(screen.getByText('Start immediately in background'))
    expect(draft.definition.runInBackground).toBe(true)
    expect(isDraftDirty(draft)).toBe(true)

    rerender(<PreparationOptionalRows draft={draft} sharedEdit={false} onChange={onChange} />)
    fireEvent.click(screen.getByText('Wait for setup to finish'))
    expect(draft.definition.runInBackground).toBe(false)
    expect(isDraftDirty(draft)).toBe(false)
  })

  it('shows the Runs in background badge on PreparationDefinitionCard and updates summary sentence', () => {
    render(
      <PreparationDefinitionCard
        data={{
          phase: 'setup',
          profileId: 'default',
          entry: {
            definition: {
              id: 'setup-1',
              profileId: 'default',
              phase: 'setup',
              invocation: { type: 'command', command: 'bun install', directory: '.' },
              runInBackground: true,
            },
            source: 'local',
            review: 'enabled',
          },
        }}
        busy={false}
        onEdit={vi.fn()}
        onReview={vi.fn()}
        apply={vi.fn(async () => true)}
      />,
    )

    expect(screen.getByText('Runs in background')).toBeInTheDocument()
    expect(
      preparationSummarySentence({
        phase: 'setup',
        command: 'bun install',
        directory: '.',
        storage: 'local',
        runInBackground: true,
      }).after,
    ).toContain('in the background when each new worktree is created')
  })
})
