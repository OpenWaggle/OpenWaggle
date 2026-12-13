import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  execFileMock,
  hostCallsMock,
  loadGitHandlers,
  registeredHandler,
  resetGitHandlerMocks,
} from './git-handler.test-harness'
import type { GitCallback } from './git-handler-stacked-gates.test-harness'

// The Host's sessionless events reach this window's relay as the event pump delivers them.
vi.mock('../../session-host/session-host-events', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../session-host/session-host-events')>()
  const relay = await import('../../session-host/session-host-sessionless-relay')
  return {
    ...original,
    publishSessionHostEvent: (payload: Parameters<typeof original.publishSessionHostEvent>[0]) => {
      relay.relaySessionlessMachineEvent(payload)
    },
  }
})

function window(id: number) {
  return { id, isDestroyed: () => false, send: vi.fn() }
}

/** Git answers every command; `update-index` waits for `staged` so a test can act mid-run. */
function answerCommit(staged: Promise<void>) {
  execFileMock.mockImplementation(
    (_command: string, args: string[], _options: unknown, callback: GitCallback) => {
      const joined = args.join(' ')
      if (joined === 'rev-parse --is-inside-work-tree') return callback(null, 'true\n', '')
      if (joined === 'symbolic-ref --quiet --short HEAD') return callback(null, 'feature/x\n', '')
      if (joined.includes('update-index ')) {
        void staged.then(() => callback(null, '', ''))
        return undefined
      }
      if (joined === 'rev-parse -q --verify MERGE_HEAD') {
        return callback(Object.assign(new Error('no MERGE_HEAD'), { code: 1 }), '', '')
      }
      return callback(null, '', '')
    },
  )
}

function hostCallOptions(channel: string) {
  const call = hostCallsMock.mock.calls.find(([name]) => name === channel)
  const args: unknown = call?.[1]
  return Array.isArray(args) ? args : []
}

/*
 * A stacked action runs in the Session Host, which keys its progress and cancellation by an id
 * the window chose for it (ADR 0079). Progress goes back to the window that asked, under the id
 * its renderer chose, and a cancel from that window reaches the Host's id.
 */
describe('stacked action progress and cancellation through the Session Host', () => {
  beforeEach(async () => {
    resetGitHandlerMocks()
    const { registerGitHandlers } = await loadGitHandlers()
    registerGitHandlers()
  })

  it('sends progress only to the window that started the action, under its own id', async () => {
    answerCommit(Promise.resolve())
    const asking = window(1)
    const other = window(2)
    const run = registeredHandler('git:stacked-action:run')
    if (!run) throw new Error('the stacked action handler was not registered')

    const result = await run({ sender: asking }, '/tmp/repo', {
      action: 'commit',
      commitMessage: 'Ship it',
      paths: ['a.txt'],
      operationId: 'renderer-op',
    })

    expect(result).toMatchObject({ ok: true })
    const progress = asking.send.mock.calls.filter(
      ([channel]) => channel === 'git:stacked-action:progress',
    )
    expect(progress.length).toBeGreaterThan(0)
    for (const [, payload] of progress) {
      expect(payload).toMatchObject({ operationId: 'renderer-op', workingPath: '/tmp/repo' })
    }
    expect(other.send).not.toHaveBeenCalled()
    const [, hostOptions] = hostCallOptions('git:stacked-action:run-confirmed')
    expect(hostOptions).toMatchObject({ operationId: expect.any(String) })
    expect(hostOptions).not.toMatchObject({ operationId: 'renderer-op' })
  })

  it('cancels by the Host id from the window that started it, and nowhere else', async () => {
    const staged = Promise.withResolvers<void>()
    answerCommit(staged.promise)
    const asking = window(1)
    const run = registeredHandler('git:stacked-action:run')
    const cancel = registeredHandler('git:stacked-action:cancel')
    if (!run || !cancel) throw new Error('the stacked action handlers were not registered')

    const running = run({ sender: asking }, '/tmp/repo', {
      action: 'commit',
      commitMessage: 'Ship it',
      paths: ['a.txt'],
      operationId: 'renderer-op',
    })
    await vi.waitFor(() =>
      expect(
        execFileMock.mock.calls.some(([, args]) => String(args).includes('update-index')),
      ).toBe(true),
    )

    await expect(cancel({ sender: window(2) }, 'renderer-op')).resolves.toBe(false)
    await expect(cancel({ sender: asking }, 'renderer-op')).resolves.toBe(true)
    staged.resolve()
    await running

    const [, hostOptions] = hostCallOptions('git:stacked-action:run-confirmed')
    const hostOperationId =
      typeof hostOptions === 'object' && hostOptions !== null && 'operationId' in hostOptions
        ? hostOptions.operationId
        : null
    expect(hostCallOptions('git:stacked-action:cancel')).toEqual([hostOperationId])
  })
})
