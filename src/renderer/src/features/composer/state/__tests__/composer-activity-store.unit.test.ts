import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  draftActivity,
  preparingAttachmentsIn,
  trackAttachmentPreparation,
  useComposerActivityStore,
} from '../composer-activity-store'
import { useComposerStore } from '../composer-store'

const SHOWN_AFTER_MS = 150

function deferred<Value>() {
  let resolve: (value: Value) => void = () => undefined
  let reject: (cause: Error) => void = () => undefined
  const promise = new Promise<Value>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

function preparingNames(contextKey: string | null) {
  return preparingAttachmentsIn(useComposerActivityStore.getState().preparing, contextKey).map(
    ({ name }) => name,
  )
}

describe('attachments being prepared', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useComposerActivityStore.setState({ drafts: {}, preparing: [] })
    useComposerStore.setState({ activeDraftContextKey: 'session:one' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists a slow preparation in the draft that started it until it settles', async () => {
    const work = deferred<string>()

    const tracked = trackAttachmentPreparation(work.promise, ['shot.png', 'notes.txt'])
    expect(preparingNames('session:one')).toEqual([])
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(preparingNames('session:one')).toEqual(['shot.png', 'notes.txt'])
    expect(preparingNames('session:two')).toEqual([])
    expect(draftActivity('session:one').preparingAttachments).toBe(1)
    work.resolve('done')
    await expect(tracked).resolves.toBe('done')
    expect(preparingNames('session:one')).toEqual([])
    expect(draftActivity('session:one').preparingAttachments).toBe(0)
  })

  it('never lists a preparation that settles at once', async () => {
    await trackAttachmentPreparation(Promise.resolve('done'), ['notes.txt'])
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(useComposerActivityStore.getState().preparing).toEqual([])
  })

  it('stops listing a preparation that fails', async () => {
    const work = deferred<string>()
    const tracked = trackAttachmentPreparation(work.promise, ['Quote.md'])
    vi.advanceTimersByTime(SHOWN_AFTER_MS)
    expect(preparingNames('session:one')).toEqual(['Quote.md'])

    work.reject(new Error('Host unavailable'))

    await expect(tracked).rejects.toThrow('Host unavailable')
    expect(useComposerActivityStore.getState().preparing).toEqual([])
  })

  it('lists nothing for a long paste, whose own chip shows it', async () => {
    const work = deferred<string>()
    const tracked = trackAttachmentPreparation(work.promise)
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(useComposerActivityStore.getState().preparing).toEqual([])
    work.resolve('done')
    await tracked
  })
})
