import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { afterEach, describe, expect, it } from 'vitest'
import { loadExtensionManifest } from '../manifest-loader'

const MANIFEST = {
  manifestVersion: 1,
  id: 'memory-notebook',
  name: 'Memory Notebook',
  version: '0.1.0',
  sdk: { openwaggle: '>=0.1.0 <0.2.0' },
  sourceFiles: ['src/index.ts'],
  builtArtifacts: ['dist/index.js'],
}

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.map((directory) => fs.rm(directory, { recursive: true })))
  directories.length = 0
})

async function manifestFile(openUrlSchemes: readonly string[]) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-manifest-'))
  directories.push(directory)
  const manifestPath = path.join(directory, OPENWAGGLE_EXTENSION.MANIFEST_FILE)
  await fs.writeFile(manifestPath, JSON.stringify({ ...MANIFEST, openUrlSchemes }))
  return manifestPath
}

// Q66: a scheme off the SDK's allow list never makes a manifest invalid, so changing the list
// never stops an installed extension from loading.
describe('a manifest that declares note link schemes OpenWaggle does not open', () => {
  it('loads, with a warning that names each ignored scheme', async () => {
    const manifestPath = await manifestFile(['obsidian', 'craft', 'file'])

    const loaded = await loadExtensionManifest(manifestPath)

    expect(loaded.manifest?.openUrlSchemes).toEqual(['obsidian', 'craft', 'file'])
    expect(loaded.diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'open-url-scheme-ignored',
        message: expect.stringMatching(/^openUrlSchemes\.1: Ignored craft: /u),
        path: manifestPath,
      },
      {
        severity: 'warning',
        code: 'open-url-scheme-ignored',
        message:
          'openUrlSchemes.2: Ignored file: OpenWaggle never opens file: links for an extension.',
        path: manifestPath,
      },
    ])
  })

  it('warns about nothing when every scheme is on the list', async () => {
    const loaded = await loadExtensionManifest(await manifestFile(['obsidian', 'zotero']))

    expect(loaded.diagnostics).toEqual([])
  })
})
