import { SessionId } from '@shared/types/brand'
import type { SessionPopOutState } from '@shared/types/session-pop-out'
import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import {
  loadSessionPopOutState,
  useIsSessionPoppedOut,
  useSessionPopOutStore,
} from '../state/session-pop-out-store'

/*
 * The renderer's receive path of `session-pop-out:changed`. The window reads the state once per
 * page, so this file holds one test: a fresh page.
 */
const mocks = vi.hoisted(() => {
  const listeners: ((state: SessionPopOutState) => void)[] = []
  const read: { resolve: (state: SessionPopOutState) => void } = { resolve: () => undefined }
  return {
    listeners,
    read,
    getSessionPopOutState: vi.fn(
      () =>
        new Promise<SessionPopOutState>((resolve) => {
          read.resolve = resolve
        }),
    ),
  }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSessionPopOutState: mocks.getSessionPopOutState,
    onSessionPopOutChanged: (listener: (state: SessionPopOutState) => void) => {
      mocks.listeners.push(listener)
      return () => undefined
    },
  }),
}))

const A = SessionId('session-a')
const B = SessionId('session-b')

function Row({ sessionId }: { readonly sessionId: SessionId }) {
  return <span data-testid={sessionId}>{useIsSessionPoppedOut(sessionId) ? 'Popped out' : ''}</span>
}

const announce = (state: SessionPopOutState) => {
  for (const listener of mocks.listeners) listener(state)
}

it('follows the change event, and drops a read that an event overtook', async () => {
  render(
    <>
      <Row sessionId={A} />
      <Row sessionId={B} />
    </>,
  )
  expect(useSessionPopOutStore.getState().known).toBe(false)

  const loading = loadSessionPopOutState()
  // Loading twice reads once and listens once.
  void loadSessionPopOutState()
  expect(mocks.getSessionPopOutState).toHaveBeenCalledTimes(1)
  expect(mocks.listeners).toHaveLength(1)

  // B pops out while the read is on its way; the read then answers with what was true before.
  act(() => announce({ sessionId: B }))
  await act(async () => {
    mocks.read.resolve({ sessionId: A })
    await loading
  })

  expect(useSessionPopOutStore.getState()).toEqual({ poppedOutSessionId: B, known: true })
  expect(screen.getByTestId(B)).toHaveTextContent('Popped out')
  expect(screen.getByTestId(A)).toHaveTextContent('')

  act(() => announce({ sessionId: A }))
  expect(screen.getByTestId(A)).toHaveTextContent('Popped out')
  expect(screen.getByTestId(B)).toHaveTextContent('')

  act(() => announce({ sessionId: null }))
  expect(screen.getByTestId(A)).toHaveTextContent('')
  expect(useSessionPopOutStore.getState()).toEqual({ poppedOutSessionId: null, known: true })
})
