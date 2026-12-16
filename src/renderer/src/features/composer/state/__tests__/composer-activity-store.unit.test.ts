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

function preparingIn(contextKey: string | null) {
  return preparingAttachmentsIn(useComposerActivityStore.getState().preparing, contextKey)
}

/** The names whose chips show in the draft `contextKey`. */
function preparingNames(contextKey: string | null) {
  return preparingIn(contextKey)
    .filter(({ shown }) => shown)
    .map(({ name }) => name)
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
    // Their slots are held at once; their chips wait.
    expect(preparingIn('session:one')).toHaveLength(2)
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

  it('never shows a preparation that settles at once', async () => {
    await trackAttachmentPreparation(Promise.resolve('done'), ['notes.txt'])
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(useComposerActivityStore.getState().preparing).toEqual([])
  })

  it('keeps a preparation in the draft that started it after a switch to another', async () => {
    const work = deferred<string>()
    const tracked = trackAttachmentPreparation(work.promise, ['shot.png'])

    useComposerStore.setState({ activeDraftContextKey: 'session:two' })
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(preparingNames('session:two')).toEqual([])
    expect(preparingNames('session:one')).toEqual(['shot.png'])
    work.resolve('done')
    await tracked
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

  it('holds a slot for a long paste but never shows its chip, which it has of its own', async () => {
    const work = deferred<string>()
    const tracked = trackAttachmentPreparation(work.promise, ['Pasted Text 1.md'], { chip: false })
    vi.advanceTimersByTime(SHOWN_AFTER_MS)

    expect(preparingIn('session:one').map(({ name }) => name)).toEqual(['Pasted Text 1.md'])
    expect(preparingNames('session:one')).toEqual([])
    work.resolve('done')
    await tracked
    expect(preparingIn('session:one')).toEqual([])
  })
})
