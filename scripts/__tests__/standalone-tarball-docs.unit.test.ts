import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { generateInstalledDocs } from '../installed-docs-generator'
import { assertInstalledDocsBundle, installedDocsProblems } from '../standalone-tarball-docs'
import { verifyTarballResources } from '../standalone-tarball-probe'

const temporaryRoots: string[] = []

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-tarball-docs-'))
  temporaryRoots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

async function bundleWith(index: unknown, files: readonly string[] = []) {
  const bundle = path.join(await makeTempDir(), 'openwaggle-docs')
  await fs.mkdir(bundle, { recursive: true })
  await fs.writeFile(path.join(bundle, 'index.json'), JSON.stringify(index))
  for (const file of files) {
    await fs.mkdir(path.dirname(path.join(bundle, file)), { recursive: true })
    await fs.writeFile(path.join(bundle, file), '# Topic\n')
  }
  return bundle
}

describe('standalone tarball installed docs check', () => {
  it('accepts the bundle docs:generate writes, which lists topics and has no pages key', async () => {
    const root = await makeTempDir()
    const bundle = path.join(root, 'openwaggle-docs')
    await generateInstalledDocs({ outputRoot: bundle, generatedAt: '2026-06-05T00:00:00.000Z' })
    await fs.writeFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'GPL-3.0\n')
    await fs.copyFile(
      path.resolve('build/extensions-directory.json'),
      path.join(root, 'extensions-directory.json'),
    )

    await expect(installedDocsProblems(bundle)).resolves.toEqual([])
    // The smoke's own entry point, which read a `pages` array and refused every real bundle.
    await expect(verifyTarballResources(root)).resolves.toBeUndefined()
  })

  it('names an index without topics, of another version, or missing', async () => {
    await expect(
      installedDocsProblems(await bundleWith({ schemaVersion: 1, topics: [] })),
    ).resolves.toEqual(['index.json lists no topics'])
    await expect(
      installedDocsProblems(await bundleWith({ pages: [{ slug: 'intro' }] })),
    ).resolves.toEqual(['index.json has schemaVersion undefined, expected 1'])
    const empty = await makeTempDir()
    await expect(installedDocsProblems(empty)).resolves.toEqual([
      `${path.join(empty, 'index.json')} is missing`,
    ])
  })

  it('names each topic whose file is missing or outside the bundle', async () => {
    const bundle = await bundleWith(
      {
        schemaVersion: 1,
        topics: [
          { bundlePath: 'topics/present.md' },
          { bundlePath: 'topics/absent.md' },
          { bundlePath: '../outside.md' },
          { title: 'no path' },
        ],
      },
      ['topics/present.md'],
    )
    await expect(installedDocsProblems(bundle)).resolves.toEqual([
      'topics[1] file topics/absent.md is missing',
      'topics[2].bundlePath ../outside.md leaves the bundle',
      'topics[3] has no bundlePath',
    ])
    await expect(assertInstalledDocsBundle(bundle)).rejects.toThrow(
      /cannot load: topics\[1\] file topics\/absent\.md is missing; /u,
    )
  })
})
