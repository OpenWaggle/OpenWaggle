import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readStandaloneMetadata, runTarballProbe } from '../standalone-tarball-probe'
import { nodeRuntime } from '../support/node-runtime'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

interface FakeManifest {
  readonly main?: string
  readonly type?: 'module'
  readonly exports?: { readonly import: string }
}

/** An extracted tarball root whose `app/node_modules` holds `packages`. */
async function extractedRoot(packages: ReadonlyMap<string, FakeManifest>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-tarball-resolve-'))
  temporaryRoots.push(root)
  await fs.mkdir(path.join(root, 'app'), { recursive: true })
  await fs.writeFile(path.join(root, 'app', 'package.json'), '{"name":"openwaggle"}')
  for (const [name, manifest] of packages) {
    const dir = path.join(root, 'app', 'node_modules', name)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, ...manifest }))
    await fs.writeFile(path.join(dir, 'index.js'), 'module.exports = 1\n')
    await fs.writeFile(path.join(dir, 'index.mjs'), 'export default 1\n')
  }
  return root
}

describe('standalone tarball required package resolution', () => {
  it('resolves CommonJS and ESM-only roots from app/ and names each one it cannot', async () => {
    const root = await extractedRoot(
      new Map<string, FakeManifest>([
        ['cjs-root', { main: 'index.js' }],
        ['esm-only', { type: 'module', exports: { import: './index.mjs' } }],
      ]),
    )
    // The probe always runs on the tarball's Node; here, the Node on PATH runs it by path.
    const probe = {
      executable: nodeRuntime().execPath,
      mode: 'resolve' as const,
      rootDirectory: root,
      env: process.env,
    }
    await expect(
      runTarballProbe({ ...probe, requiredPackages: ['cjs-root', 'esm-only'] }),
    ).resolves.toBe('{"mode":"resolve","resolved":2}')
    await expect(
      runTarballProbe({ ...probe, requiredPackages: ['cjs-root', 'dropped-root'] }),
    ).rejects.toThrow(/resolve probe failed: Not resolvable from app\/: dropped-root \(/u)
  })

  it('refuses a standalone.json without the required package list', async () => {
    const root = await extractedRoot(new Map())
    const metadata = {
      kind: 'standalone-host',
      version: '1.0.0',
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '26.15.0',
      supportTier: 'supported',
      buildChannel: 'stable',
    }
    await fs.writeFile(path.join(root, 'app', 'standalone.json'), JSON.stringify(metadata))
    await expect(readStandaloneMetadata(root)).rejects.toThrow(/requiredPackages/u)
    await fs.writeFile(
      path.join(root, 'app', 'standalone.json'),
      JSON.stringify({ ...metadata, requiredPackages: ['sharp'] }),
    )
    await expect(readStandaloneMetadata(root)).resolves.toMatchObject({
      requiredPackages: ['sharp'],
    })
  })
})
