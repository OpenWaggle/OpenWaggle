import fs from 'node:fs/promises'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { loadServerCliModule } from '../server-cli-module'
import { provideServerCliPeers, serverCliPeer } from '../server-cli-module-peers'
import {
  SERVER_CLI_PEER_PACKAGES,
  SERVER_CLI_PEER_SOURCES,
  type ServerCliPeer,
  type ServerCliPeers,
} from '../server-cli-module-file'

const CHECKOUT = path.join(import.meta.dirname, '..', '..', '..', '..', '..')
// The pre-push hook runs this test for a change to a file it names by its full repository path,
// or under a directory it names as a literal (ADR 0099), so every source it walks is named here.
const MODULE_DIRECTORY = 'src/main/adapters/server-cli'
const MODULE_ENTRY = `${MODULE_DIRECTORY}/server-cli-module-entry.ts`
/** The sources the module bundles from outside its directory. */
const SOURCES_OUTSIDE_DIRECTORY = ['src/main/adapters/platform/xdg-base-folder.ts']
const IMPORT_PATTERN = /(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+'([^']+)'/gu
const DYNAMIC_IMPORT_PATTERN = /import\('(\.[^']+)'\)/gu

function isPeer(value: string): value is ServerCliPeer {
  return SERVER_CLI_PEER_PACKAGES.some((peer) => peer === value) || isPeerSource(value)
}

function isPeerSource(value: string) {
  return SERVER_CLI_PEER_SOURCES.some((peer) => peer === value)
}

/** The checkout path a relative import resolves to, or the specifier of a package import. */
function resolveImport(fromFile: string, specifier: string) {
  if (specifier.startsWith('@shared/')) return `src/shared/${specifier.slice('@shared/'.length)}.ts`
  if (!specifier.startsWith('.')) return specifier
  const resolved = path.resolve(path.dirname(fromFile), specifier)
  return path.relative(CHECKOUT, resolved.endsWith('.ts') ? resolved : `${resolved}.ts`)
}

/** The members an import clause reads of its module: named imports, or `namespace.member` uses. */
function membersRead(clause: string, source: string) {
  const namespace = /^\*\s+as\s+(\w+)$/u.exec(clause.trim())?.[1]
  if (namespace) {
    return [...source.matchAll(new RegExp(`\\b${namespace}\\.(\\w+)`, 'gu'))].map(
      (match) => match[1] ?? '',
    )
  }
  return clause
    .replace(/[{}]/gu, '')
    .split(',')
    .map((entry) => entry.trim().split(/\s+as\s+/u)[0] ?? '')
    .filter((name) => !name.startsWith('type '))
}

/** Each peer the module's own sources import, with the members they read of it. */
async function peerMembersUsed() {
  const used = new Map<ServerCliPeer, Set<string>>()
  const pending = [MODULE_ENTRY]
  const seen = new Set<string>()
  while (pending.length > 0) {
    const file = pending.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    const absolute = path.join(CHECKOUT, file)
    const source = await fs.readFile(absolute, 'utf8')
    for (const [, specifier = ''] of source.matchAll(DYNAMIC_IMPORT_PATTERN)) {
      pending.push(resolveImport(absolute, specifier))
    }
    for (const [, typeOnly, clause = '', specifier = ''] of source.matchAll(IMPORT_PATTERN)) {
      const target = resolveImport(absolute, specifier)
      if (typeOnly) continue
      if (!isPeer(target)) {
        if (target.startsWith('src/')) pending.push(target)
        continue
      }
      const members = used.get(target) ?? new Set<string>()
      used.set(target, members)
      for (const member of membersRead(clause, source)) if (member) members.add(member)
    }
  }
  return { used, sources: [...seen] }
}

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
      if (!(member in actual)) continue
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
    const { used, sources } = await peerMembersUsed()
    expect(
      sources.filter((source) => !source.startsWith(`${MODULE_DIRECTORY}/`)).sort(),
      'name each source the module bundles from outside its directory in SOURCES_OUTSIDE_DIRECTORY',
    ).toEqual(SOURCES_OUTSIDE_DIRECTORY)

    expect(await unwiredMembers(await handedPeers(), used)).toEqual([])
  })

  it('reports a member handed over as another function of its peer', async () => {
    const handed = fromPartial<ServerCliPeers>({ 'effect/Effect': { catch: Effect.fail } })
    const used = new Map<ServerCliPeer, ReadonlySet<string>>([
      ['effect/Effect', new Set(['catch'])],
    ])

    expect(await unwiredMembers(handed, used)).toEqual(['effect/Effect: catch'])
  })
})
