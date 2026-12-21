import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  hostDependencyEdges,
  OPTIONAL_HOST_ROOTS,
  resolveStandaloneHostPackagePlan,
  standaloneHostRequiredRoots,
} from '../standalone-host-closure'
import { RUNTIME_RESOLVED_PACKAGES } from '../packaged-runtime-packages'
import { assertStagedPackagePlan, missingStagedPackages } from '../standalone-host-stage'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

async function makeTempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryRoots.push(dir)
  return dir
}

/** A hoisted `node_modules` with `packages` (name -> its dependency fields) installed. */
async function projectWith(
  packages: Readonly<
    Record<
      string,
      {
        readonly dependencies?: Readonly<Record<string, string>>
        readonly optionalDependencies?: Readonly<Record<string, string>>
        readonly peerDependencies?: Readonly<Record<string, string>>
        readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional: boolean }>>
      }
    >
  >,
) {
  const projectRoot = await makeTempDir('ow-host-closure-')
  // Every closure also starts from the packages the bundles resolve at run time.
  const runtimeResolved = Object.fromEntries(RUNTIME_RESOLVED_PACKAGES.map((name) => [name, {}]))
  for (const [name, manifest] of Object.entries({ ...runtimeResolved, ...packages })) {
    const dir = path.join(projectRoot, 'node_modules', name)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, ...manifest }))
  }
  return projectRoot
}

describe('standalone Host closure fails closed', () => {
  it('throws for a required root that is not installed', async () => {
    const projectRoot = await projectWith({ present: {} })
    expect(() =>
      resolveStandaloneHostPackagePlan({
        projectRoot,
        targetArch: 'x64',
        externals: ['present', 'missing-root'],
      }),
    ).toThrow(/package missing-root is not installed \(the Host bundles load it/u)
  })

  it('throws for a dependency or required peer that is not installed', async () => {
    const missingDependency = await projectWith({ parent: { dependencies: { gone: '1' } } })
    expect(() =>
      resolveStandaloneHostPackagePlan({
        projectRoot: missingDependency,
        targetArch: 'x64',
        externals: ['parent'],
      }),
    ).toThrow(/package gone is not installed \(parent requires it/u)

    const missingPeer = await projectWith({ parent: { peerDependencies: { peer: '1' } } })
    expect(() =>
      resolveStandaloneHostPackagePlan({
        projectRoot: missingPeer,
        targetArch: 'x64',
        externals: ['parent'],
      }),
    ).toThrow(/package peer is not installed/u)
  })

  it('skips an optional dependency, an optional peer, and an optional root that are absent', async () => {
    const projectRoot = await projectWith({
      parent: {
        optionalDependencies: { 'maybe-native': '1' },
        peerDependencies: { 'maybe-peer': '1' },
        peerDependenciesMeta: { 'maybe-peer': { optional: true } },
      },
    })
    const plan = resolveStandaloneHostPackagePlan({
      projectRoot,
      targetArch: 'x64',
      externals: ['parent', 'bufferutil', 'utf-8-validate'],
    })
    expect([...plan.hoisted.keys()].sort()).toEqual(['parent', ...RUNTIME_RESOLVED_PACKAGES].sort())
  })

  it('treats a name listed both as a dependency and an optional dependency as optional', () => {
    expect(
      hostDependencyEdges({
        dependencies: { a: '1', both: '1' },
        optionalDependencies: { both: '1' },
        peerDependencies: { p: '1', q: '1' },
        peerDependenciesMeta: { q: { optional: true } },
      }),
    ).toEqual([
      { name: 'a', optional: false },
      { name: 'p', optional: false },
      { name: 'both', optional: true },
    ])
  })

  it('lists every root but the optional ones as required for the tarball smoke', () => {
    const required = standaloneHostRequiredRoots()
    expect(required).toEqual(expect.arrayContaining(['better-sqlite3', 'node-pty', 'sharp']))
    for (const optional of OPTIONAL_HOST_ROOTS) expect(required).not.toContain(optional)
  })

  it('resolves the real checkout closure without throwing', () => {
    expect(() =>
      resolveStandaloneHostPackagePlan({ projectRoot: process.cwd(), targetArch: 'x64' }),
    ).not.toThrow()
  })
})

describe('staged standalone Host packages', () => {
  it('names every hoisted and nested placement missing from the staged node_modules', async () => {
    const appNodeModules = await makeTempDir('ow-host-staged-')
    for (const placement of ['kept', 'parent/node_modules/nested-kept']) {
      await fs.mkdir(path.join(appNodeModules, placement), { recursive: true })
      await fs.writeFile(path.join(appNodeModules, placement, 'package.json'), '{}')
    }
    const plan = {
      hoisted: new Map([
        ['kept', '/src/kept'],
        ['dropped', '/src/dropped'],
      ]),
      nested: [
        {
          relativePath: 'parent/node_modules/nested-kept',
          name: 'nested-kept',
          sourceDirectory: '',
        },
        {
          relativePath: 'parent/node_modules/nested-gone',
          name: 'nested-gone',
          sourceDirectory: '',
        },
      ],
    }
    expect(await missingStagedPackages(appNodeModules, plan)).toEqual([
      'dropped',
      'parent/node_modules/nested-gone',
    ])
    await expect(assertStagedPackagePlan(appNodeModules, plan)).rejects.toThrow(
      /lacks 2 planned package\(s\): dropped, parent\/node_modules\/nested-gone/u,
    )
  })
})
