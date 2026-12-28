import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createPendingChanges } from '../pending-changes'

function deferred() {
  let resolve: () => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<void>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

function setup() {
  const changes = createPendingChanges<boolean>()
  const view = renderHook(() => changes.usePendingValue('task'))
  return { changes, view }
}

describe('createPendingChanges', () => {
  it('shows the value from the click until the Host answered and the data was read again', async () => {
    const { changes, view } = setup()
    const sent = deferred()
    const reread = deferred()
    let outcome: Promise<boolean> = Promise.resolve(false)
    act(() => {
      outcome = changes.change('task', false, {
        send: () => sent.promise,
        reread: () => reread.promise,
        onFailure: () => undefined,
      })
    })
    expect(view.result.current).toBe(false)

    await act(async () => sent.resolve())
    // A read that began before the click lands now: the switch still shows the click.
    expect(view.result.current).toBe(false)

    await act(async () => {
      reread.resolve()
      await outcome
    })
    await expect(outcome).resolves.toBe(true)
    expect(view.result.current).toBeUndefined()
  })

  it('explains a refusal and stops showing the change once the data was read again', async () => {
    const { changes, view } = setup()
    const onFailure = vi.fn()
    const reread = vi.fn(() => Promise.resolve())
    let outcome: Promise<boolean> = Promise.resolve(true)
    act(() => {
      outcome = changes.change('task', true, {
        send: () => Promise.reject(new Error('schedule_ended')),
        reread,
        onFailure,
      })
    })
    expect(view.result.current).toBe(true)

    await act(async () => outcome)
    await expect(outcome).resolves.toBe(false)
    expect(onFailure).toHaveBeenCalledWith(new Error('schedule_ended'))
    expect(reread).toHaveBeenCalledOnce()
    expect(view.result.current).toBeUndefined()
  })

  // Rapid clicks: the first answer must neither reread nor drop the second click's position.
  it('keeps the last click until every change of its key settled, then reads once', async () => {
    const { changes, view } = setup()
    const first = deferred()
    const second = deferred()
    const reread = vi.fn(() => Promise.resolve())
    const onFailure = vi.fn()
    act(() => {
      void changes.change('task', false, { send: () => first.promise, reread, onFailure })
      void changes.change('task', true, { send: () => second.promise, reread, onFailure })
    })
    expect(view.result.current).toBe(true)

    await act(async () => first.reject(new Error('busy')))
    expect(onFailure).toHaveBeenCalledOnce()
    expect(reread).not.toHaveBeenCalled()
    expect(view.result.current).toBe(true)

    await act(async () => second.resolve())
    await vi.waitFor(() => expect(view.result.current).toBeUndefined())
    expect(reread).toHaveBeenCalledOnce()
  })

  // Two calls in flight could reach the Host out of order and leave it at the first click.
  it('sends the changes of one key one at a time, and those of another at once', async () => {
    const { changes } = setup()
    const first = deferred()
    const request = { reread: () => Promise.resolve(), onFailure: () => undefined }
    const second = vi.fn(() => Promise.resolve())
    const other = vi.fn(() => Promise.resolve())
    let outcome: Promise<boolean> = Promise.resolve(false)
    act(() => {
      void changes.change('task', false, { ...request, send: () => first.promise })
      outcome = changes.change('task', true, { ...request, send: second })
      void changes.change('other', true, { ...request, send: other })
    })
    expect(other).toHaveBeenCalledOnce()
    await act(async () => Promise.resolve())
    expect(second).not.toHaveBeenCalled()

    await act(async () => first.reject(new Error('busy')))
    await act(async () => outcome)
    expect(second).toHaveBeenCalledOnce()
    await expect(outcome).resolves.toBe(true)
  })

  it('keeps a click made while the previous change reads again', async () => {
    const { changes, view } = setup()
    const reread = deferred()
    const rereading = vi.fn(() => reread.promise)
    act(() => {
      void changes.change('task', false, {
        send: () => Promise.resolve(),
        reread: rereading,
        onFailure: () => undefined,
      })
    })
    await vi.waitFor(() => expect(rereading).toHaveBeenCalledOnce())
    const later = deferred()
    act(() => {
      void changes.change('task', true, {
        send: () => later.promise,
        reread: () => Promise.resolve(),
        onFailure: () => undefined,
      })
    })

    await act(async () => reread.resolve())
    expect(view.result.current).toBe(true)

    await act(async () => later.resolve())
    await vi.waitFor(() => expect(view.result.current).toBeUndefined())
  })

  it('keeps an accepted change while reading it again fails, and tries that read again', async () => {
    vi.useFakeTimers()
    try {
      const { changes, view } = setup()
      const reread = vi
        .fn(() => Promise.resolve())
        .mockRejectedValueOnce(new Error('The Session Host is not running.'))
      act(() => {
        void changes.change('task', true, {
          send: () => Promise.resolve(),
          reread,
          onFailure: () => undefined,
        })
      })
      await act(() => vi.advanceTimersByTimeAsync(900))
      expect(reread).toHaveBeenCalledOnce()
      expect(view.result.current).toBe(true)

      await act(() => vi.advanceTimersByTimeAsync(200))
      expect(reread).toHaveBeenCalledTimes(2)
      expect(view.result.current).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up after two more failed reads, and stops trying once a newer click is made', async () => {
    vi.useFakeTimers()
    try {
      const { changes, view } = setup()
      const failing = vi.fn(() => Promise.reject(new Error('The Session Host is not running.')))
      const request = { send: () => Promise.resolve(), onFailure: () => undefined }
      act(() => void changes.change('task', true, { ...request, reread: failing }))
      await act(() => vi.advanceTimersByTimeAsync(5_900))
      expect(view.result.current).toBe(true)
      await act(() => vi.advanceTimersByTimeAsync(200))
      expect(failing).toHaveBeenCalledTimes(3)
      expect(view.result.current).toBeUndefined()

      failing.mockClear()
      act(() => void changes.change('task', true, { ...request, reread: failing }))
      await act(() => vi.advanceTimersByTimeAsync(500))
      const later = deferred()
      act(() => {
        void changes.change('task', false, {
          ...request,
          send: () => later.promise,
          reread: () => Promise.resolve(),
        })
      })
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(failing).toHaveBeenCalledOnce()
      expect(view.result.current).toBe(false)
      later.resolve()
      await act(() => vi.advanceTimersByTimeAsync(10))
      expect(view.result.current).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops showing a change even when explaining it and reading again both fail', async () => {
    const { changes, view } = setup()
    let outcome: Promise<boolean> = Promise.resolve(true)
    act(() => {
      outcome = changes.change('task', true, {
        send: () => Promise.reject(new Error('refused')),
        reread: () => Promise.reject(new Error('The Session Host is not running.')),
        onFailure: () => {
          throw new Error('no toast')
        },
      })
    })
    expect(view.result.current).toBe(true)

    await act(async () => outcome)
    await expect(outcome).resolves.toBe(false)
    expect(view.result.current).toBeUndefined()
  })
})
