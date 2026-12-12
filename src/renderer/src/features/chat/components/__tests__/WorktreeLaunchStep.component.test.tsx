import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LaunchStepState } from '../../lib/worktree-launch-steps'
import { WorktreeStep } from '../WorktreeLaunchStep'

const STATES: readonly LaunchStepState[] = ['pending', 'active', 'complete', 'failed', 'waiting']
const LONG_LABEL =
  'Creating worktree ow/session-workspace-c2f82c35-b66e-4984-9b25-ffb098a13a17 from main'

/*
 * QA round 19: when "Creating worktree …" wrapped to two lines, its tick shrank, since a flex
 * item shrinks by default. Every step's icon now keeps its size.
 */
describe('a launch step with a label that wraps', () => {
  it.each(STATES)('keeps its %s icon from shrinking', (state) => {
    const { container } = render(<WorktreeStep label={LONG_LABEL} state={state} />)

    const icon = container.querySelector('svg')
    expect(icon).toHaveClass('size-3.5', 'shrink-0')
  })
})

// QA round 20 (D20-1): `text-status-error` is no colour of the theme, so the cross was grey.
describe('a failed launch step', () => {
  it('draws its cross in the error colour', () => {
    const { container } = render(<WorktreeStep label="Creating worktree" state="failed" />)

    expect(container.querySelector('svg')).toHaveClass('text-error-text')
  })
})
