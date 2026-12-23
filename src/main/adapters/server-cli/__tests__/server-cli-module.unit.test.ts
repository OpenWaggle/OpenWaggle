import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { loadServerCliModule } from '../server-cli-module'
import { provideServerCliPeers, serverCliPeer } from '../server-cli-module-peers'
import { type ServerCliPeer, type ServerCliPeers } from '../server-cli-module-file'
import { isPeerSource, peerMembersUsed } from './server-cli-peer-reads.test-support'

const CHECKOUT = path.join(import.meta.dirname, '..', '..', '..', '..', '..')
// The pre-push hook runs this test for a change to a file it names by its full repository path,
// or under a directory it names as a literal (ADR 0099), so every source it walks is named here.
const MODULE_DIRECTORY = 'src/main/adapters/server-cli'
const MODULE_ENTRY = `${MODULE_DIRECTORY}/server-cli-module-entry.ts`
/** The sources the module bundles from outside its directory. */
const SOURCES_OUTSIDE_DIRECTORY = ['src/main/adapters/platform/xdg-base-folder.ts']

async function actualModule(peer: ServerCliPeer) {
  const module: unknown = isPeerSource(peer)
    ? await import(path.join(CHECKOUT, peer))
    : await import(peer)
  return typeof module === 'object' && module !== null ? module : {}
}

/** The peers the main bundle hands the built module. */
async function handedPeers() {
  let handed: ServerCliPeers | undefined
  await loadServerCliModule('/app/out/main/server-cli-module.js', {
    requireFile: () => ({
      loadServerCli: async (peers: ServerCliPeers) => {
        handed = peers
        return {}
      },
    }),
    flushCompileCache: vi.fn(),
    defer: vi.fn(),
  })
  if (handed === undefined) throw new Error('the module was handed no peers')
  return handed
}

/** `peer: member` for each runtime member read that the module is not handed as the peer's own. */
async function unwiredMembers(
  handed: ServerCliPeers,
  used: ReadonlyMap<ServerCliPeer, ReadonlySet<string>>,
) {
  const unwired: string[] = []
  for (const [peer, members] of used) {
    const actual = await actualModule(peer)
    const given: object = handed[peer]
    for (const member of members) {
      if (!(member in actual)) {
        unwired.push(`${peer}: ${member}, which the peer does not export`)
        continue
      }
      if (Reflect.get(given, member) !== Reflect.get(actual, member)) {
        unwired.push(`${peer}: ${member}`)
      }
    }
  }
  return unwired
}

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

  // The built module reads each peer from the object the main bundle hands it, so a member left
  // out of it is undefined at runtime: `openwaggle setup` failed calling `Effect.timeoutOption` and
  // `Effect.promise`, which only the source-level tests, importing `effect` itself, could reach.
  it('hands the module every runtime member its sources read of a peer', async () => {
    const { used, sources, unsupported } = await peerMembersUsed(CHECKOUT, MODULE_ENTRY)
    expect(
      unsupported,
      'the sources read these peers in a way the walker cannot name the members of: extend readsOf',
    ).toEqual([])
    expect(
      sources.filter((source) => !source.startsWith(`${MODULE_DIRECTORY}/`)).sort(),
      'name each source the module bundles from outside its directory in SOURCES_OUTSIDE_DIRECTORY',
    ).toEqual(SOURCES_OUTSIDE_DIRECTORY)

    expect(await unwiredMembers(await handedPeers(), used)).toEqual([])
  })

  it.each([
    ['handed over as another function of its peer', 'catch', { catch: Effect.fail }, 'catch'],
    ['left out of the handed peer', 'catch', { fail: Effect.fail }, 'catch'],
    ['its peer does not export', 'nope', {}, 'nope, which the peer does not export'],
  ])('reports a member %s', async (_name, member, given, reported) => {
    const handed = fromPartial<ServerCliPeers>({ 'effect/Effect': given })
    const used = new Map<ServerCliPeer, ReadonlySet<string>>([['effect/Effect', new Set([member])]])

    expect(await unwiredMembers(handed, used)).toEqual([`effect/Effect: ${reported}`])
  })
})
