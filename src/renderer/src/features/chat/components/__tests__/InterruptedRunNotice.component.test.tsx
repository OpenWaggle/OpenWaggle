import { SessionBranchId, SupportedModelId } from '@shared/types/brand'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { InterruptedRunNotice } from '../InterruptedRunNotice'

const props = {
  runId: 'run-1',
  branchId: SessionBranchId('branch-main'),
  runMode: 'classic',
  model: SupportedModelId('openai/gpt-5.5'),
  interruptedAt: Date.now(),
} as const

describe('InterruptedRunNotice', () => {
  it('says OpenWaggle closed for a Run the Host recorded as interrupted', () => {
    render(<InterruptedRunNotice {...props} onDismiss={vi.fn()} />)

    expect(screen.getByText('Run interrupted')).toBeInTheDocument()
    expect(screen.getByText(/OpenWaggle closed before this standard run finished/)).toBeVisible()
  })

  // QA round 6 of #599: the Session of a killed Host kept saying "Working".
  it('says the Session Host stopped for a Run the window lost with its Host', () => {
    render(<InterruptedRunNotice {...props} hostStopped />)

    expect(screen.getByText('Run interrupted')).toBeInTheDocument()
    expect(screen.getByText('The Session Host stopped before this run finished.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /dismiss/i })).toBeNull()
  })

  // QA round 6 of #599: the card kept saying "4m ago" for as long as it was up.
  it('keeps its age current while it stays on screen', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    try {
      render(<InterruptedRunNotice {...props} interruptedAt={1_000_000 - 4 * 60_000} />)
      expect(screen.getByText('4m ago')).toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(3 * 60_000)
      })

      expect(screen.getByText('7m ago')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
