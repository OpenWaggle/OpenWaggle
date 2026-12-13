import { SessionId } from '@shared/types/brand'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { SessionRowSecondLine } from '../SessionRowSecondLine'

const POPPED_OUT = SessionId('popped-out')

function renderLine(id: SessionId) {
  return render(
    <SessionRowSecondLine
      session={{ id, title: 'Title', projectPath: null, createdAt: 1, updatedAt: 1 }}
      stateLabel="Working"
      stateColorVar="var(--color-neutral)"
      phaseLabel={null}
      projectLabel=""
      shortcutIndex={null}
    />,
  )
}

describe('Session row while its Session is popped out', () => {
  afterEach(() => {
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: false })
  })

  it('reads "Popped out" before its state, and stops when the Session returns', () => {
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: POPPED_OUT, known: true }))
    renderLine(POPPED_OUT)

    expect(screen.getByText('Popped out')).toBeInTheDocument()
    expect(screen.getByText('Working')).toBeInTheDocument()

    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))

    expect(screen.queryByText('Popped out')).not.toBeInTheDocument()
  })

  it('reads nothing extra on another Session’s row', () => {
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: POPPED_OUT, known: true }))
    renderLine(SessionId('other'))

    expect(screen.queryByText('Popped out')).not.toBeInTheDocument()
  })
})
