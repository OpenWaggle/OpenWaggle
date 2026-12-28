import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { dispatchLocalHostCommand, UPDATE_HOST_STOP_DEADLINE_MS } from '../local-host-command'

const payload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'stop' },
} as const
const updatePayload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'stop', purpose: 'update' },
} as const

function caller(identity: Partial<LocalSessionCallerIdentity>) {
  return fromPartial<LocalSessionCallerIdentity>(identity)
}

describe('Session Host stop command', () => {
  it('lets the local user stop the Host and reports what it waits for', async () => {
    const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 1 }))

    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId: 'local-user:ada' }),
        payload,
        countBlockingRuns: async () => 2,
        requestHostStop,
        processId: 4242,
      }),
    ).resolves.toEqual({
      contract: 'local-host-v1',
      response: {
        contractVersion: 1,
        operation: 'stop',
        hostInstanceId: 'host-1',
        blockingRuns: 2,
        blockingActions: 1,
      },
    })
    expect(requestHostStop).toHaveBeenCalledTimes(1)
    expect(requestHostStop).toHaveBeenCalledWith({})
  })

  it.each([
    ['the desktop app', 'gui:local-user'],
    ['openwaggle update or the install script', 'local-user:ada'],
  ])('lets %s stop the Host for an update, within a deadline', async (_label, callerId) => {
    const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 1 }))

    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId }),
        payload: updatePayload,
        countBlockingRuns: async () => 0,
        requestHostStop,
        processId: 4242,
      }),
    ).resolves.toMatchObject({
      // The installer waits for this process, because macOS still counts it after its socket closes.
      response: { hostInstanceId: 'host-1', blockingActions: 1, processId: 4242 },
    })
    // The update already let Runs finish or asked the user; an Action such as a dev server must
    // not keep the old version's Host, and with it the update, waiting.
    expect(requestHostStop).toHaveBeenCalledWith({ deadlineMs: UPDATE_HOST_STOP_DEADLINE_MS })
  })

  it('refuses a desktop-app stop that is not for an update', async () => {
    const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 0 }))

    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId: 'gui:local-user' }),
        payload,
        countBlockingRuns: async () => 0,
        requestHostStop,
      }),
    ).rejects.toMatchObject({ code: 'capability_denied' })
    expect(requestHostStop).not.toHaveBeenCalled()
  })

  it('still stops when the Runs it waits for cannot be counted', async () => {
    const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 0 }))

    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId: 'local-user:ada' }),
        payload,
        countBlockingRuns: async () => {
          throw new Error('database busy')
        },
        requestHostStop,
      }),
    ).resolves.toMatchObject({ response: { blockingRuns: null } })
    expect(requestHostStop).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'a named profile',
      {
        callerId: 'local-user:ada',
        profileAuthority: fromPartial<NonNullable<LocalSessionCallerIdentity['profileAuthority']>>(
          {},
        ),
      },
    ],
    [
      'the desktop app with a named profile',
      {
        callerId: 'gui:local-user',
        profileAuthority: fromPartial<NonNullable<LocalSessionCallerIdentity['profileAuthority']>>(
          {},
        ),
      },
    ],
    ['an agent', { callerId: 'session-agent:s-1:r-1' }],
  ] satisfies [string, Partial<LocalSessionCallerIdentity>][])(
    'refuses %s without stopping anything',
    async (_label, identity) => {
      const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 1 }))

      await expect(
        dispatchLocalHostCommand({
          caller: caller(identity),
          payload: updatePayload,
          countBlockingRuns: async () => 0,
          requestHostStop,
        }),
      ).rejects.toMatchObject({ code: 'capability_denied' })
      expect(requestHostStop).not.toHaveBeenCalled()
    },
  )
})

const restartPayload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'stop', purpose: 'restart' },
} as const
const statusPayload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'status' },
} as const

const refusedCallers = [
  [
    'a named profile',
    {
      callerId: 'local-user:ada',
      profileAuthority: fromPartial<NonNullable<LocalSessionCallerIdentity['profileAuthority']>>(
        {},
      ),
    },
  ],
  ['an agent', { callerId: 'session-agent:s-1:r-1' }],
  ['an MCP client', { callerId: 'transient-mcp:abc' }],
] satisfies [string, Partial<LocalSessionCallerIdentity>][]

describe('Session Host restart stop (ADR 0110)', () => {
  it.each([
    ['the desktop app', 'gui:local-user'],
    ['the local CLI', 'local-user:ada'],
  ])('lets %s restart the Host: it drains, then interrupts its Runs', async (_label, callerId) => {
    const order: string[] = []
    const requestHostStop = vi.fn(() => {
      order.push('drain')
      return { hostInstanceId: 'host-1', runningActions: 0 }
    })
    const interruptRunsForRestart = vi.fn(async () => {
      order.push('interrupt')
    })

    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId }),
        payload: restartPayload,
        countBlockingRuns: async () => 2,
        requestHostStop,
        interruptRunsForRestart,
        processId: 4242,
      }),
    ).resolves.toMatchObject({
      response: { operation: 'stop', hostInstanceId: 'host-1', blockingRuns: 2, processId: 4242 },
    })
    // The update's deadline bounds what the interrupt leaves, such as a running Action.
    expect(requestHostStop).toHaveBeenCalledWith({ deadlineMs: UPDATE_HOST_STOP_DEADLINE_MS })
    // Draining first, so no Worker update or queued Follow-up starts a Run in their place.
    expect(order).toEqual(['drain', 'interrupt'])
  })

  it('answers the stop even when interrupting a Run fails', async () => {
    await expect(
      dispatchLocalHostCommand({
        caller: caller({ callerId: 'local-user:ada' }),
        payload: restartPayload,
        countBlockingRuns: async () => 1,
        requestHostStop: () => ({ hostInstanceId: 'host-1', runningActions: 0 }),
        interruptRunsForRestart: async () => {
          throw new Error('stuck')
        },
        processId: 4242,
      }),
    ).resolves.toMatchObject({ response: { processId: 4242 } })
  })

  it.each(refusedCallers)('refuses a restart from %s', async (_label, identity) => {
    const requestHostStop = vi.fn(() => ({ hostInstanceId: 'host-1', runningActions: 0 }))
    const interruptRunsForRestart = vi.fn(async () => undefined)

    await expect(
      dispatchLocalHostCommand({
        caller: caller(identity),
        payload: restartPayload,
        countBlockingRuns: async () => 0,
        requestHostStop,
        interruptRunsForRestart,
      }),
    ).rejects.toMatchObject({ code: 'capability_denied' })
    expect(requestHostStop).not.toHaveBeenCalled()
    expect(interruptRunsForRestart).not.toHaveBeenCalled()
  })
})

describe('Session Host status (ADR 0110)', () => {
  function status(identity: Partial<LocalSessionCallerIdentity>, draining = false) {
    return dispatchLocalHostCommand({
      caller: caller(identity),
      payload: statusPayload,
      countBlockingRuns: async () => 3,
      requestHostStop: () => {
        throw new Error('status must not stop the Host')
      },
      readHostState: () => ({ hostInstanceId: 'host-1', runningActions: 1, draining }),
      lookUpHostUser: async () => 'failed',
      processId: 4242,
    })
  }

  it.each([
    ['the desktop app', 'gui:local-user'],
    ['the local CLI', 'local-user:ada'],
  ])('answers %s with what a restart needs, also while it drains', async (_label, callerId) => {
    await expect(status({ callerId }, true)).resolves.toEqual({
      contract: 'local-host-v1',
      response: {
        contractVersion: 1,
        operation: 'status',
        hostInstanceId: 'host-1',
        processId: 4242,
        userLookup: 'failed',
        activeRuns: 3,
        runningActions: 1,
        draining: true,
      },
    })
  })

  it.each(refusedCallers)('refuses %s', async (_label, identity) => {
    await expect(status(identity)).rejects.toMatchObject({ code: 'capability_denied' })
  })
})
