import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateInstalledDocs } from '../installed-docs-generator'
import { assertBuildableDocsBundle } from '../standalone-host-docs'

let root = ''
let bundle = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-docs-'))
  bundle = path.join(root, 'openwaggle-docs')
  await generateInstalledDocs({ outputRoot: bundle, generatedAt: '2026-06-05T00:00:00.000Z' })
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function rewriteIndex(change: (index: unknown) => unknown) {
  const indexPath = path.join(bundle, 'index.json')
  const index: unknown = JSON.parse(await fs.readFile(indexPath, 'utf8'))
  await fs.writeFile(indexPath, JSON.stringify(change(index)))
}

describe('standalone Host build docs gate', () => {
  it('lets the build ship the bundle docs:generate writes', async () => {
    await expect(assertBuildableDocsBundle(bundle)).resolves.toBeUndefined()
  })

  it('fails the build on an index the schema accepts but that lists no topics', async () => {
    await rewriteIndex((index) => ({ ...Object(index), topics: [] }))
    await expect(assertBuildableDocsBundle(bundle)).rejects.toThrow(/lists no topics/u)
  })

  it('fails the build on an index the Host could not decode', async () => {
    await rewriteIndex(() => ({ pages: [{ slug: 'intro' }] }))
    await expect(assertBuildableDocsBundle(bundle)).rejects.toThrow(
      /does not match the installed docs schema the Host reads/u,
    )
  })

  it('fails the build when a listed topic file is gone', async () => {
    await fs.rm(path.join(bundle, 'topics', 'openwaggle', 'getting-started', 'installation.md'))
    await expect(assertBuildableDocsBundle(bundle)).rejects.toThrow(
      /file topics\/openwaggle\/getting-started\/installation\.md is missing/u,
    )
  })

  it('fails the build without generated docs and says how to make them', async () => {
    await fs.rm(bundle, { recursive: true })
    await expect(assertBuildableDocsBundle(bundle)).rejects.toThrow(
      /index\.json; run `bun run docs:generate` first/u,
    )
  })
})
