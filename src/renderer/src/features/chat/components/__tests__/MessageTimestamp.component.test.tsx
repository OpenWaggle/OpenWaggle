import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useMessageClock } from '../../state/message-clock'
import { MessageTimestamp } from '../MessageTimestamp'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-06-03T09:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

it('moves every mounted age forward together on the shared 30-second tick', () => {
  const sentAt = new Date()
  render(
    <>
      <MessageTimestamp createdAt={sentAt} />
      <MessageTimestamp createdAt={sentAt} />
    </>,
  )
  expect(screen.getAllByText('just now')).toHaveLength(2)

  act(() => {
    vi.advanceTimersByTime(60_000)
  })

  expect(screen.getAllByText('1m ago')).toHaveLength(2)
  expect(vi.getTimerCount()).toBe(1)
})

it('catches up when it mounts after the clock stopped', () => {
  const { unmount } = render(<MessageTimestamp createdAt={new Date()} />)
  unmount()
  expect(vi.getTimerCount()).toBe(0)

  vi.setSystemTime(new Date('2026-06-03T12:00:00Z'))
  render(<MessageTimestamp createdAt={new Date('2026-06-03T09:00:00Z')} />)

  expect(screen.getByText('3h ago')).toBeInTheDocument()
})

it('renders the current time first, not the time the clock stopped at', () => {
  const { unmount } = render(<MessageTimestamp createdAt={new Date()} />)
  unmount()
  vi.setSystemTime(new Date('2026-06-03T12:00:00Z'))

  const rendered: number[] = []
  function Probe() {
    rendered.push(useMessageClock())
    return null
  }
  render(<Probe />)

  expect(rendered[0]).toBe(Date.now())
})

it('catches up when the system clock moved back while it was stopped', () => {
  const { unmount } = render(<MessageTimestamp createdAt={new Date()} />)
  unmount()
  vi.setSystemTime(new Date('2026-06-03T08:00:00Z'))

  const rendered: number[] = []
  function Probe() {
    rendered.push(useMessageClock())
    return null
  }
  render(<Probe />)

  expect(rendered[0]).toBe(Date.now())
})

it('is left out of a transcript copy', () => {
  render(<MessageTimestamp createdAt={new Date()} />)

  expect(screen.getByText('just now')).toHaveAttribute('data-copy-skip')
})
