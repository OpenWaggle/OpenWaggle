import { describe, expect, it, vi } from 'vitest'

const requestGuiMachine = vi.hoisted(() =>
  vi.fn<(channel: string, laneKey: string, args: readonly unknown[]) => Promise<unknown>>(),
)
const reconnected = vi.hoisted(() => new Array<() => void>())
const broadcastToWindows = vi.hoisted(() => vi.fn())
vi.mock('../session-host/gui-machine-client', () => ({
  requestGuiMachine,
  onGuiMachineReconnected: (listener: () => void) => reconnected.push(listener),
}))
vi.mock('../utils/broadcast', () => ({ broadcastToWindows }))

import {
  DesktopNativeRecoveryUnavailableError,
  makeDesktopNativeAdmission,
  noticeTerminalsInDoubtRefusal,
  readDesktopNativeAdmissionIssue,
  recoverDesktopNativeAdmissionWithTerminals,
  watchDesktopNativeAdmission,
} from '../desktop-native-admission'

describe('desktop native admission quarantine', () => {
  it('leaves native admission unchanged before quarantine', async () => {
    const admission = makeDesktopNativeAdmission()
    expect(admission.getIssue()).toBeNull()
    expect(() => admission.assertAdmission()).not.toThrow()
    expect(await admission.recover()).toEqual({ outcome: 'recovered' })
  })

  it('retains its first reason until a recovery succeeds', () => {
    const admission = makeDesktopNativeAdmission()
    admission.quarantine({ reason: 'Previous desktop ownership remains uncertain.' })
    admission.quarantine({ reason: 'A later connection recovered.' })
    expect(admission.getIssue()).toBe('Previous desktop ownership remains uncertain.')
    expect(() => admission.assertAdmission()).toThrow(
      'Previous desktop ownership remains uncertain.',
    )
  })

  it('uses a clear bounded reason that names what the user attests to', () => {
    const empty = makeDesktopNativeAdmission()
    empty.quarantine({ reason: '  ' })
    expect(empty.getIssue()).toContain('Sessions remain available')
    expect(empty.getIssue()).toContain('Git operation')
    // Terminals run in the Session Host since revision 34 (ADR 0079): not the window's half.
    expect(empty.getIssue()).not.toContain('terminals,')
    const oversized = makeDesktopNativeAdmission()
    oversized.quarantine({ reason: 'a'.repeat(5000) })
    expect(oversized.getIssue()).toHaveLength(4096)
  })

  it('lifts quarantine only through the recovery its caller offered, once at a time', async () => {
    const admission = makeDesktopNativeAdmission()
    const recover = vi.fn(async () => {})
    admission.quarantine({ recover })
    const [first, second] = await Promise.all([admission.recover(), admission.recover()])
    expect(first).toEqual({ outcome: 'recovered' })
    expect(second).toEqual({ outcome: 'recovered' })
    expect(recover).toHaveBeenCalledOnce()
    expect(admission.getIssue()).toBeNull()
    expect(() => admission.assertAdmission()).not.toThrow()
  })

  it('stays quarantined and reports a retryable failure', async () => {
    const admission = makeDesktopNativeAdmission()
    const recover = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Host refused'))
      .mockResolvedValueOnce()
    admission.quarantine({ recover })
    expect(await admission.recover()).toEqual({
      outcome: 'failed',
      message: 'Host refused',
      retryable: true,
    })
    expect(admission.getIssue()).not.toBeNull()
    expect(await admission.recover()).toEqual({ outcome: 'recovered' })
    expect(admission.getIssue()).toBeNull()
  })

  it('bounds and redacts the failure it publishes to the renderer', async () => {
    const admission = makeDesktopNativeAdmission()
    admission.quarantine({
      recover: async () => {
        throw new Error(`Desktop tools could not be recovered. Reason: ${'x'.repeat(80_000)}`)
      },
    })
    const outcome = await admission.recover()
    if (outcome.outcome !== 'failed') throw new Error('Expected a failure')
    expect(outcome.message.length).toBeLessThanOrEqual(601)
    expect(outcome.message.startsWith('Desktop tools could not be recovered.')).toBe(true)
  })

  it('marks a failure that cannot succeed from this window as not retryable', async () => {
    const admission = makeDesktopNativeAdmission()
    admission.quarantine({
      recover: async () => {
        throw new DesktopNativeRecoveryUnavailableError('OpenWaggle is quitting.')
      },
    })
    expect(await admission.recover()).toEqual({
      outcome: 'failed',
      message: 'OpenWaggle is quitting.',
      retryable: false,
    })
  })

  it('refuses recovery when none was offered', async () => {
    const admission = makeDesktopNativeAdmission()
    admission.quarantine({ reason: 'Uncertain ownership.' })
    expect(await admission.recover()).toMatchObject({
      outcome: 'failed',
      retryable: false,
      message: expect.stringContaining('Quit and reopen OpenWaggle'),
    })
    expect(admission.getIssue()).toBe('Uncertain ownership.')
  })
})

describe('the Session Host half of the paused-tools notice', () => {
  const inDoubt = { ownerKeys: ['session-1'], workingPaths: ['/repo'], legacy: false }

  it('adds the terminals a stopped Host left running, naming the dev server attestation', async () => {
    requestGuiMachine.mockResolvedValueOnce(inDoubt)
    const issue = await readDesktopNativeAdmissionIssue()
    expect(requestGuiMachine).toHaveBeenLastCalledWith(
      'terminal:read-in-doubt',
      'terminal-admission',
      [],
    )
    expect(issue).toMatch(/^Desktop tools are paused\. /)
    expect(issue).toContain('dev server')
    expect(issue).toContain('New terminals work')
  })

  it('names the previous version when its terminals are in doubt', async () => {
    requestGuiMachine.mockResolvedValueOnce({ ...inDoubt, legacy: true })
    await expect(readDesktopNativeAdmissionIssue()).resolves.toContain(
      'previous OpenWaggle version',
    )
  })

  it('shows nothing when the Host has nothing in doubt or cannot be reached', async () => {
    requestGuiMachine.mockResolvedValueOnce(null)
    await expect(readDesktopNativeAdmissionIssue()).resolves.toBeNull()
    requestGuiMachine.mockRejectedValueOnce(new Error('not connected'))
    await expect(readDesktopNativeAdmissionIssue()).resolves.toBeNull()
    requestGuiMachine.mockResolvedValueOnce({ ownerKeys: 'not a list' })
    await expect(readDesktopNativeAdmissionIssue()).resolves.toBeNull()
  })

  it('recovers the Host half with the person attestation, and reports its failure', async () => {
    requestGuiMachine.mockResolvedValueOnce(undefined)
    await expect(recoverDesktopNativeAdmissionWithTerminals()).resolves.toEqual({
      outcome: 'recovered',
    })
    expect(requestGuiMachine).toHaveBeenLastCalledWith(
      'terminal:recover-in-doubt',
      'terminal-admission',
      [],
    )
    requestGuiMachine.mockRejectedValueOnce(new Error('Host refused'))
    await expect(recoverDesktopNativeAdmissionWithTerminals()).resolves.toMatchObject({
      outcome: 'failed',
      retryable: true,
    })
  })

  it('asks the windows to read the notice again when the Host comes back or refuses a removal', () => {
    watchDesktopNativeAdmission()
    broadcastToWindows.mockClear()

    for (const listener of reconnected) listener()
    expect(broadcastToWindows).toHaveBeenCalledExactlyOnceWith('app:native-admission-changed', null)

    noticeTerminalsInDoubtRefusal(Object.assign(new Error('refused'), { code: 'conflict' }))
    noticeTerminalsInDoubtRefusal(
      Object.assign(new Error('refused'), { code: 'terminals_in_doubt' }),
    )
    expect(broadcastToWindows).toHaveBeenCalledTimes(2)
  })

  it('reads the notice again later when the Host could not be read', async () => {
    vi.useFakeTimers()
    try {
      // A reconnect starts the retries over.
      watchDesktopNativeAdmission()
      for (const listener of reconnected) listener()
      broadcastToWindows.mockClear()
      requestGuiMachine.mockRejectedValueOnce(new Error('timed out'))
      await readDesktopNativeAdmissionIssue()
      expect(broadcastToWindows).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(2_000)

      expect(broadcastToWindows).toHaveBeenCalledExactlyOnceWith(
        'app:native-admission-changed',
        null,
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
