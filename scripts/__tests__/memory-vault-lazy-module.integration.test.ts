import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { DEFAULT_MEMORY_VAULT_SETTINGS } from '../../src/shared/types/memory'
import * as Effect from 'effect/Effect'
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { agentNote } from '../../src/main/adapters/memory/__tests__/vault-test-support'
import {
  lazyVaultOperations,
  loadMemoryVaultModule,
} from '../../src/main/adapters/memory/memory-vault'
import { MEMORY_VAULT_MODULE_FILE_NAME } from '../../src/main/adapters/memory/memory-vault-module-file'
import { createVaultMemoryProvider } from '../../src/main/adapters/memory/vault-memory-provider'
import { PERSONAL_NOTES } from '../../src/main/domain/memory/note'
import { MemoryProviderError } from '../../src/main/ports/memory-provider'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModules } from '../vite/main-lazy-modules'
import { MEMORY_VAULT_LAZY_MODULE } from '../vite/memory-vault-lazy-module'

/**
 * The Vault provider's file as the main build emits it (scripts/vite/memory-vault-lazy-module.ts),
 * loaded by its loader with the main bundle's peers and driven as the Host drives it. Built inside
 * the checkout, as beside the main bundle.
 */
let outDir = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'memory-vault-lazy-module-'))
  await buildMainLazyModules([MEMORY_VAULT_LAZY_MODULE], outDir, {
    define: MAIN_LAZY_MODULE_DEFINE,
    alias: [{ find: /^@shared\//u, replacement: `${path.resolve('src/shared')}/` }],
  })
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

async function builtVault() {
  const root = await mkdtemp(path.resolve('.tmp', 'memory-vault-built-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const vault = path.join(root, 'Vault')
  await mkdir(vault)
  const opened = lazyVaultOperations({
    folder: path.join(root, 'data'),
    load: () => loadMemoryVaultModule(path.join(outDir, MEMORY_VAULT_MODULE_FILE_NAME), NODE),
  })
  onTestFinished(() => opened.close())
  const provider = createVaultMemoryProvider({
    settings: () => Effect.succeed({ ...DEFAULT_MEMORY_VAULT_SETTINGS, folder: vault }),
    operations: opened.operations,
  })
  return { vault, provider }
}

describe('the Vault provider file', () => {
  it('holds only the provider: what it shares with the main bundle is handed over', async () => {
    const code = await readFile(path.join(outDir, MEMORY_VAULT_MODULE_FILE_NAME), 'utf8')
    const required = [...code.matchAll(/require\("([^"]+)"\)/gu)].map((match) => match[1])
    expect(new Set(required)).toEqual(new Set(['node:crypto']))
  })

  it("reads the user's pages, writes the agent's own and finds both", async () => {
    const { vault, provider } = await builtVault()
    await writeFile(
      path.join(vault, 'About me.md'),
      '---\nopenwaggle: always\n---\nI live in Lisbon.\n',
    )
    const note = agentNote({ text: 'Prefers trains to planes.' })
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note }))
    expect(await readdir(path.join(vault, 'OpenWaggle'))).toEqual(['Prefers trains to planes.md'])

    const always = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, load: 'always' }))
    expect(always.notes.map((held) => held.text).sort()).toEqual([
      'About me',
      'Prefers trains to planes.',
    ])
    const found = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'Lisbon' }),
    )
    expect(found.results.map((result) => result.passage)).toEqual(['I live in Lisbon.'])
  })

  it("refuses a change to the user's page with the main bundle's own error", async () => {
    const { vault, provider } = await builtVault()
    await writeFile(path.join(vault, 'Travel.md'), 'Window seat, always.\n')
    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    const page = notes.find((held) => held.text === 'Travel')
    if (!page) throw new Error('Expected the page to be read')
    const refused = await Effect.runPromise(
      Effect.flip(provider.save({ scope: PERSONAL_NOTES, note: { ...page, details: 'Aisle.' } })),
    )
    expect(refused).toBeInstanceOf(MemoryProviderError)
    expect(refused.reason).toBe('invalid')
    expect(await readFile(path.join(vault, 'Travel.md'), 'utf8')).toBe('Window seat, always.\n')
  })
})
