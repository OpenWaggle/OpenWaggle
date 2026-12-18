import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useTerminalStore } from '@/features/terminal'
import { revealWhenSessionOpens } from '../../session-open-reveal'
import { useSessionOpenReveal } from '../useSessionOpenReveal'

/*
 * What the pop-out could not show opens here once this window shows the Session and has read it.
 * Before then the Right panel and the Terminal would open for another owner.
 */
function loaded(id: string) {
  const detail: SessionDetail = {
    id: SessionId(id),
    title: id,
    projectPath: '/repo',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  }
  return detail
}

/** The Terminal of the Session `asked`, as the real Terminal store holds it. */
function askedTerminal() {
  const group = useTerminalStore.getState().groups.asked
  return { open: group?.panelOpen ?? false, tabs: group?.tabs.length ?? 0 }
}

const showSurface = vi.fn()
const showRunningWorkers = vi.fn()
const togglePanel = vi.fn()

function renderReveal(sessionKey: string | null, panelOpen = false) {
  return renderHook(
    (props: { sessionKey: string | null }) =>
      useSessionOpenReveal({
        sessionKey: props.sessionKey,
        panelOpen,
        showSurface,
        showRunningWorkers,
        togglePanel,
      }),
    { initialProps: { sessionKey } },
  )
}

beforeEach(() => {
  showSurface.mockClear()
  showRunningWorkers.mockClear()
  togglePanel.mockClear()
  useTerminalStore.setState({ groups: {} })
  useChatStore.setState(useChatStore.getInitialState(), true)
})

it('waits until the Session it is for has loaded here, then shows it once', () => {
  revealWhenSessionOpens('asked', { kind: 'surface', surface: 'hive' })
  useChatStore.setState({ activeSession: loaded('shown') })
  const view = renderReveal('asked')
  expect(showSurface).not.toHaveBeenCalled()

  act(() => useChatStore.setState({ activeSession: loaded('asked') }))
  expect(showSurface).toHaveBeenCalledExactlyOnceWith('hive')

  view.rerender({ sessionKey: 'shown' })
  view.rerender({ sessionKey: 'asked' })
  expect(showSurface).toHaveBeenCalledOnce()
})

it('opens the Right panel or the Terminal only when they are closed', () => {
  useChatStore.setState({ activeSession: loaded('asked') })

  revealWhenSessionOpens('asked', { kind: 'terminal' })
  renderReveal('asked').unmount()
  expect(askedTerminal()).toEqual({ open: true, tabs: 1 })

  revealWhenSessionOpens('asked', { kind: 'terminal' })
  renderReveal('asked').unmount()
  expect(askedTerminal()).toEqual({ open: true, tabs: 1 })

  revealWhenSessionOpens('asked', { kind: 'panel' })
  renderReveal('asked').unmount()
  revealWhenSessionOpens('asked', { kind: 'panel' })
  renderReveal('asked', true).unmount()
  expect(togglePanel).toHaveBeenCalledOnce()
})

// #639: a popped-out Queen's header link opens her Running Workers here, not the whole Hive.
it('opens the Hive panel on the Session’s Running Workers', () => {
  useChatStore.setState({ activeSession: loaded('asked') })
  revealWhenSessionOpens('asked', { kind: 'running-workers' })
  renderReveal('asked')
  expect(showRunningWorkers).toHaveBeenCalledOnce()
  expect(showSurface).not.toHaveBeenCalled()
})

it('drops a reveal it waited too long for', () => {
  vi.useFakeTimers()
  try {
    revealWhenSessionOpens('asked', { kind: 'panel' })
    vi.advanceTimersByTime(15_001)
    useChatStore.setState({ activeSession: loaded('asked') })
    renderReveal('asked')
    expect(togglePanel).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
