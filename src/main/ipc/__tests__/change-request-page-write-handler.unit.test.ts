import type { ChangeRequestWriteCandidate } from '@shared/types/change-request-write'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The Pull requests page's native confirmation (ADR 0108): main process only, starts on Cancel. */

const mocks = vi.hoisted(() => ({
  relayingHandle: vi.fn(),
  invokeHost: vi.fn(),
  showMessageBox: vi.fn(),
}))

class RelayedHostResult {
  readonly value: unknown
  constructor(value: unknown) {
    this.value = value
  }
}

vi.mock('../typed-ipc', () => ({ relayingHandle: mocks.relayingHandle, RelayedHostResult }))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: mocks.invokeHost,
}))
vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: () => null,
  showMessageBox: mocks.showMessageBox,
}))

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const CONFIRM: ChangeRequestWriteCandidate = {
  status: 'confirm',
  confirmation: {
    title: 'Close pull request',
    message: 'Close "Fix" without merging?',
    detail: 'acme/app#7',
    confirmLabel: 'Close pull request',
  },
}
const DONE = { status: 'done', detail: null }

async function write(value: unknown) {
  const { registerChangeRequestPageWriteHandler } =
    await import('../change-request-page-write-handler')
  registerChangeRequestPageWriteHandler()
  const handler: unknown = mocks.relayingHandle.mock.calls.at(-1)?.[1]
  if (typeof handler !== 'function') throw new Error('Expected the write relay.')
  const result: unknown = await Effect.runPromise(handler({ sender: {} }, TARGET, value))
  return result instanceof RelayedHostResult ? result.value : result
}

/** The Host answers `candidate` for the candidate and `DONE` for the write. */
function host(candidate: unknown) {
  mocks.invokeHost.mockImplementation(async (channel: string) => ({
    handled: true,
    result: channel === 'change-requests:write-candidate' ? candidate : DONE,
  }))
}

function channels() {
  return mocks.invokeHost.mock.calls.map(([channel]) => channel)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the confirmation of a write that cannot be undone', () => {
  it('asks with Cancel as the default and the Escape answer, then writes once confirmed', async () => {
    host(CONFIRM)
    mocks.showMessageBox.mockResolvedValue({ response: 1 })

    await expect(write({ action: 'close' })).resolves.toEqual(DONE)

    expect(mocks.showMessageBox).toHaveBeenCalledWith(null, {
      type: 'warning',
      title: 'Close pull request',
      message: 'Close "Fix" without merging?',
      detail: 'acme/app#7',
      buttons: ['Cancel', 'Close pull request'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    expect(channels()).toEqual([
      'change-requests:write-candidate',
      'change-requests:write-confirmed',
    ])
  })

  it('writes nothing when the person declines', async () => {
    host(CONFIRM)
    mocks.showMessageBox.mockResolvedValue({ response: 0 })

    await expect(write({ action: 'close' })).resolves.toEqual({
      status: 'cancelled',
      message: 'Nothing was changed.',
    })
    expect(channels()).toEqual(['change-requests:write-candidate'])
  })

  // Issue #796: showMessageBox wrapped in Effect.promise turned a dialog rejection into a defect.
  it('answers with a not-done outcome and writes nothing when the confirmation dialog rejects', async () => {
    host(CONFIRM)
    mocks.showMessageBox.mockRejectedValue(new Error('Dialog blocked under automation'))

    await expect(write({ action: 'close' })).resolves.toEqual({
      status: 'failed',
      code: 'unknown',
      message: 'OpenWaggle could not ask you to confirm this, so nothing was changed. Try again.',
    })
    expect(channels()).toEqual(['change-requests:write-candidate'])
  })

  it('relays a refusal or a moved head as the Host answered it, and writes nothing', async () => {
    const moved = { status: 'head-moved', headCommit: 'def5678', message: 'Moved.' }
    host(moved)

    await expect(write({ action: 'close' })).resolves.toEqual(moved)
    expect(channels()).toEqual(['change-requests:write-candidate'])
    expect(mocks.showMessageBox).not.toHaveBeenCalled()
  })

  it('writes a reversible write the Host calls ready without a dialog', async () => {
    host({ status: 'ready' })

    await expect(write({ action: 'comment', body: 'Yes' })).resolves.toEqual(DONE)
    expect(mocks.showMessageBox).not.toHaveBeenCalled()
  })

  // change-request-page-write-handler.ts wrote any write the Host called ready, with no dialog.
  it.each(['merge', 'close', 'delete-branch'])(
    'refuses a %s the Host did not ask to confirm, and writes nothing',
    async (action) => {
      host({ status: 'ready' })

      await expect(write({ action })).resolves.toMatchObject({ status: 'failed' })
      expect(channels()).toEqual(['change-requests:write-candidate'])
      expect(mocks.showMessageBox).not.toHaveBeenCalled()
    },
  )
})
