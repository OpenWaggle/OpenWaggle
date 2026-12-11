import { SessionId } from '@shared/types/brand'
import type {
  ReturnedSessionDrafts,
  SessionPopOutTakeReturnedDrafts,
} from '@shared/types/session-pop-out'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The main window reads the returned drafts, files them, then names what it filed, and only then
 * does the main process let them go. A filing that fails is tried again a moment later, then the
 * user is told.
 */
type Filing = (returned: readonly ReturnedSessionDrafts[]) => Promise<{
  readonly filed: readonly ReturnedSessionDrafts[]
  readonly unfiled: readonly ReturnedSessionDrafts[]
  readonly textFiled: readonly ReturnedSessionDrafts[]
}>

const handover = vi.hoisted(() => ({ fileReturnedSessionDrafts: vi.fn<Filing>() }))
const ipc = vi.hoisted(() => ({
  takeReturnedSessionDrafts:
    vi.fn<
      (request: SessionPopOutTakeReturnedDrafts) => Promise<readonly ReturnedSessionDrafts[]>
    >(),
}))

vi.mock('../returned-drafts-filing', () => handover)
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const { receiveReturnedSessionDrafts, RETURNED_DRAFTS_RETRY_DELAYS_MS, unnamedFiledReturnOf } =
  await import('../session-drafts')
const { useUIStore } = await import('@/shell/ui-store')

/** The toast the window shows, as the user reads it. */
function toast() {
  const shown = useUIStore.getState().toastData
  return shown === null ? null : { message: shown.message, variant: shown.variant }
}

const returned = (sessionId: string, returnId: number, input: string) => {
  const value: ReturnedSessionDrafts = {
    sessionId: SessionId(sessionId),
    returnId,
    handover: {
      drafts: [{ position: 'main', projectPath: null, input, attachments: [], wagglePreset: null }],
      editedPending: false,
      previews: [],
    },
  }
  return value
}

/** The main process: what waits, let go only once the main window names it filed. */
function mainProcess(initial: readonly ReturnedSessionDrafts[]) {
  let waiting = [...initial]
  ipc.takeReturnedSessionDrafts.mockImplementation(async ({ filed }) => {
    waiting = waiting.filter(
      (each) =>
        !filed.some((done) => done.sessionId === each.sessionId && done.returnId === each.returnId),
    )
    return waiting
  })
  return {
    waiting: () => waiting,
    add: (each: ReturnedSessionDrafts) => {
      waiting = [...waiting, each]
    },
  }
}

const fileAll: Filing = async (each) => ({ filed: each, unfiled: [], textFiled: [] })

beforeEach(() => {
  vi.useFakeTimers()
  handover.fileReturnedSessionDrafts.mockReset().mockImplementation(fileAll)
  ipc.takeReturnedSessionDrafts.mockReset()
  useUIStore.setState({ toastMessage: null, toastData: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('receiving returned drafts', () => {
  it('reads, files, then names what it filed, which the main process then lets go', async () => {
    const main = mainProcess([returned('a', 1, 'a'), returned('b', 2, 'b')])

    await receiveReturnedSessionDrafts()

    expect(ipc.takeReturnedSessionDrafts.mock.calls.map(([request]) => request)).toEqual([
      { filed: [] },
      {
        filed: [
          { sessionId: 'a', returnId: 1 },
          { sessionId: 'b', returnId: 2 },
        ],
      },
    ])
    expect(main.waiting()).toEqual([])
  })

  it('leaves a draft it could not file waiting, and tries again a moment later', async () => {
    const main = mainProcess([returned('a', 1, 'a'), returned('b', 2, 'b')])
    handover.fileReturnedSessionDrafts.mockImplementationOnce(async (each) => ({
      filed: each.slice(0, 1),
      unfiled: each.slice(1),
      textFiled: [],
    }))

    await receiveReturnedSessionDrafts()
    expect(main.waiting()).toEqual([returned('b', 2, 'b')])

    await vi.advanceTimersByTimeAsync(RETURNED_DRAFTS_RETRY_DELAYS_MS[0])
    expect(handover.fileReturnedSessionDrafts).toHaveBeenLastCalledWith([returned('b', 2, 'b')])
    expect(main.waiting()).toEqual([])
    expect(toast()).toBeNull()
  })

  it('tries again when the handover chunk does not load, then tells the user', async () => {
    const main = mainProcess([returned('a', 1, 'a')])
    handover.fileReturnedSessionDrafts.mockRejectedValue(new Error('chunk failed to load'))

    await receiveReturnedSessionDrafts()
    for (const delay of RETURNED_DRAFTS_RETRY_DELAYS_MS) await vi.advanceTimersByTimeAsync(delay)

    expect(handover.fileReturnedSessionDrafts).toHaveBeenCalledTimes(
      RETURNED_DRAFTS_RETRY_DELAYS_MS.length + 1,
    )
    expect(toast()).toEqual({
      message: expect.stringContaining('could not be put back'),
      variant: 'error',
    })
    // They still wait in the main process, for the next start.
    expect(main.waiting()).toEqual([returned('a', 1, 'a')])
  })

  it('does not file a return twice when naming it filed failed', async () => {
    const main = mainProcess([returned('a', 1, 'a')])
    const take = ipc.takeReturnedSessionDrafts.getMockImplementation()
    ipc.takeReturnedSessionDrafts
      .mockImplementationOnce(async (request) => (take ? take(request) : []))
      .mockRejectedValueOnce(new Error('main process busy'))

    await receiveReturnedSessionDrafts()
    expect(main.waiting()).toEqual([returned('a', 1, 'a')])
    // A Pop out meanwhile says so, and is not given those drafts again.
    expect(unnamedFiledReturnOf(SessionId('a'))).toBe(1)

    await vi.advanceTimersByTimeAsync(RETURNED_DRAFTS_RETRY_DELAYS_MS[0])
    expect(unnamedFiledReturnOf(SessionId('a'))).toBeUndefined()
    expect(handover.fileReturnedSessionDrafts).toHaveBeenCalledOnce()
    expect(ipc.takeReturnedSessionDrafts).toHaveBeenLastCalledWith({
      filed: [{ sessionId: 'a', returnId: 1 }],
    })
    expect(main.waiting()).toEqual([])
  })

  // Its Follow-up edit did not open after its text was filed: a Pop out meanwhile says the text is
  // here, so the pop-out is not given it again, until a later try files the rest.
  it('names a return whose filing failed past its text, until it is filed', async () => {
    const main = mainProcess([returned('a', 1, 'a')])
    handover.fileReturnedSessionDrafts.mockImplementationOnce(async (each) => ({
      filed: [],
      unfiled: each,
      textFiled: each,
    }))

    await receiveReturnedSessionDrafts()
    expect(unnamedFiledReturnOf(SessionId('a'))).toBe(1)
    expect(unnamedFiledReturnOf(SessionId('b'))).toBeUndefined()

    await vi.advanceTimersByTimeAsync(RETURNED_DRAFTS_RETRY_DELAYS_MS[0])
    expect(main.waiting()).toEqual([])
    expect(unnamedFiledReturnOf(SessionId('a'))).toBeUndefined()
  })

  // The Pop out that named it took it: nothing waits for this window any more.
  it('forgets a return filed past its text once it no longer waits', async () => {
    mainProcess([returned('a', 1, 'a')])
    handover.fileReturnedSessionDrafts.mockImplementationOnce(async (each) => ({
      filed: [],
      unfiled: each,
      textFiled: each,
    }))
    await receiveReturnedSessionDrafts()
    mainProcess([])

    await vi.advanceTimersByTimeAsync(RETURNED_DRAFTS_RETRY_DELAYS_MS[0])

    expect(unnamedFiledReturnOf(SessionId('a'))).toBeUndefined()
  })
})
