import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { loadServerCliModule } from '../server-cli-module'
import { provideServerCliPeers, serverCliPeer } from '../server-cli-module-peers'
import type { ServerCliPeers } from '../server-cli-module-file'

describe('server CLI lazy module loader (ADR 0095)', () => {
  it('refuses a peer lookup before peers are provided and resolves after', () => {
    expect(() => serverCliPeer('src/main/cli-error.ts')).toThrow(
      'before the main bundle handed it over',
    )
    const fakePeer = { marker: true }
    provideServerCliPeers(fromPartial<ServerCliPeers>({ 'src/main/cli-error.ts': fakePeer }))
    expect(serverCliPeer('src/main/cli-error.ts')).toBe(fakePeer)
  })

  it('rejects a file without loadServerCli and flushes the compile cache on success', async () => {
    const flushCompileCache = vi.fn()
    const defer = vi.fn((work: () => void) => work())
    await expect(
      loadServerCliModule('/app/out/main/server-cli-module.js', {
        requireFile: () => ({}),
        flushCompileCache,
        defer,
      }),
    ).rejects.toThrow('/app/out/main/server-cli-module.js is not the server CLI module')

    const api = { runProvidersCli: vi.fn(), runSetupCli: vi.fn(), runUninstallCli: vi.fn() }
    const loaded = await loadServerCliModule('/app/out/main/server-cli-module.js', {
      requireFile: () => ({ loadServerCli: async () => api }),
      flushCompileCache,
      defer,
    })
    expect(loaded).toBe(api)
    expect(flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
