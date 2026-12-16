import { describe, expect, it, vi } from 'vitest'
import { reapQaApp } from '../electron-qa-reap'

const LEASE = { leaseDirectory: '/tmp/openwaggle-qa-9223.lease', profilePath: '/tmp/profile' }

/** Records the cleanup steps in the order they ran; a step named in `failing` rejects. */
function cleanup(input: { readonly profileExists?: boolean; readonly failing?: string[] } = {}) {
  const order: string[] = []
  const step = (name: string) => () => {
    order.push(name)
    return input.failing?.includes(name)
      ? Promise.reject(new Error(`${name} failed`))
      : Promise.resolve()
  }
  return {
    order,
    dependencies: {
      stopElectron: step('electron'),
      profileExists: () => Promise.resolve(input.profileExists ?? true),
      stopSessionHost: step('session-host'),
      recoverLease: step('lease'),
    },
  }
}

describe('reaping a hidden QA app whose launcher died', () => {
  it('stops Electron before its Session Host, then removes the lease', async () => {
    const { dependencies, order } = cleanup()

    await reapQaApp({ ...LEASE, electronPid: 77 }, dependencies)

    expect(order).toEqual(['electron', 'session-host', 'lease'])
  })

  it('leaves Electron alone when only the lease is known', async () => {
    const { dependencies, order } = cleanup()

    await reapQaApp(LEASE, dependencies)

    expect(order).toEqual(['session-host', 'lease'])
  })

  it('removes the lease of a launcher that had already removed its profile', async () => {
    const { dependencies, order } = cleanup({ profileExists: false })

    await reapQaApp(LEASE, dependencies)

    expect(order).toEqual(['lease'])
  })

  it("names the abandoned lease by its profile, so a successor's lease is left alone", async () => {
    const recoverLease = vi.fn(() => Promise.resolve())

    await reapQaApp(LEASE, { ...cleanup().dependencies, recoverLease })

    expect(recoverLease).toHaveBeenCalledExactlyOnceWith(
      '/tmp/openwaggle-qa-9223.lease',
      '/tmp/profile',
    )
  })

  it('keeps cleaning up after a step fails, then reports the failure', async () => {
    const { dependencies, order } = cleanup({ failing: ['electron'] })

    await expect(reapQaApp({ ...LEASE, electronPid: 77 }, dependencies)).rejects.toThrow(
      'electron failed',
    )
    expect(order).toEqual(['electron', 'session-host', 'lease'])
  })

  it('reports every failure when more than one step fails', async () => {
    const { dependencies } = cleanup({ failing: ['electron', 'lease'] })

    await expect(reapQaApp({ ...LEASE, electronPid: 77 }, dependencies)).rejects.toBeInstanceOf(
      AggregateError,
    )
  })
})
