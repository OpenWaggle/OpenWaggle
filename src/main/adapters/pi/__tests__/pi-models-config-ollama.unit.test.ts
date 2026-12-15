import {
  chmod,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addOllamaToPiModels } from '../pi-models-config-ollama'

let agentDir: string

async function modelsJson() {
  const parsed: unknown = JSON.parse(await readFile(path.join(agentDir, 'models.json'), 'utf8'))
  return parsed
}

describe('addOllamaToPiModels', () => {
  beforeEach(async () => {
    agentDir = await mkdtemp(path.join(tmpdir(), 'openwaggle-pi-models-'))
  })

  afterEach(async () => {
    await rm(agentDir, { recursive: true, force: true })
  })

  it('creates models.json with an Ollama provider as Pi documents it', async () => {
    await expect(addOllamaToPiModels(['qwen2.5-coder:7b'], path.join(agentDir))).resolves.toEqual({
      outcome: 'connected',
    })

    expect(await modelsJson()).toEqual({
      providers: {
        ollama: {
          baseUrl: 'http://127.0.0.1:11434/v1',
          api: 'openai-completions',
          apiKey: 'ollama',
          models: [{ id: 'qwen2.5-coder:7b' }],
        },
      },
    })
  })

  it('keeps every other provider and setting in an existing file', async () => {
    const existing = {
      $schema: 'https://pi.dev/schemas/models.schema.json',
      providers: { anthropic: { baseUrl: 'https://proxy.example.com/v1' } },
    }
    await writeFile(path.join(agentDir, 'models.json'), JSON.stringify(existing))

    await addOllamaToPiModels(['phi4'], agentDir)

    expect(await modelsJson()).toMatchObject({
      ...existing,
      providers: { ...existing.providers, ollama: { models: [{ id: 'phi4' }] } },
    })
  })

  it('keeps who may read the file, owner-only for a new one, and leaves no temporary file', async () => {
    const file = path.join(agentDir, 'models.json')
    await addOllamaToPiModels(['phi4'], agentDir)
    expect((await stat(file)).mode & 0o777).toBe(0o600)

    await writeFile(file, '{ "providers": {} }')
    await chmod(file, 0o640)
    await addOllamaToPiModels(['phi4'], agentDir)

    expect((await stat(file)).mode & 0o777).toBe(0o640)
    expect(await readdir(agentDir)).toEqual(['models.json'])
  })

  it('writes through a symlinked models.json instead of replacing the link', async () => {
    const dotfiles = await mkdtemp(path.join(tmpdir(), 'openwaggle-dotfiles-'))
    try {
      const real = path.join(dotfiles, 'models.json')
      await writeFile(real, '{}')
      await symlink(real, path.join(agentDir, 'models.json'))

      await addOllamaToPiModels(['phi4'], agentDir)

      expect((await lstat(path.join(agentDir, 'models.json'))).isSymbolicLink()).toBe(true)
      expect(await readFile(real, 'utf8')).toContain('"ollama"')
    } finally {
      await rm(dotfiles, { recursive: true, force: true })
    }
  })

  it('refuses a models.json link whose file is missing instead of replacing the link', async () => {
    const link = path.join(agentDir, 'models.json')
    await symlink(path.join(agentDir, 'dotfiles', 'models.json'), link)

    expect(await addOllamaToPiModels(['phi4'], agentDir)).toMatchObject({ outcome: 'failed' })
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
  })

  it('never rewrites a file whose providers entry is null', async () => {
    const file = path.join(agentDir, 'models.json')
    await writeFile(file, '{ "providers": null }')

    expect(await addOllamaToPiModels(['phi4'], agentDir)).toMatchObject({ outcome: 'failed' })
    expect(await readFile(file, 'utf8')).toBe('{ "providers": null }')
  })

  it('leaves an Ollama provider the person configured as it is', async () => {
    const existing = { providers: { ollama: { baseUrl: 'http://gpu-box:11434/v1', models: [] } } }
    await writeFile(path.join(agentDir, 'models.json'), JSON.stringify(existing))

    await expect(addOllamaToPiModels(['phi4'], agentDir)).resolves.toEqual({
      outcome: 'already-configured',
    })
    expect(await modelsJson()).toEqual(existing)
  })

  it.each([
    ['not JSON', '{ "providers": { // a comment'],
    ['not an object', '[]'],
    ['providers that are not an object', '{ "providers": [] }'],
  ])('never rewrites a file that is %s', async (_case, text) => {
    await writeFile(path.join(agentDir, 'models.json'), text)

    const outcome = await addOllamaToPiModels(['phi4'], agentDir)

    expect(outcome.outcome).toBe('failed')
    expect(await readFile(path.join(agentDir, 'models.json'), 'utf8')).toBe(text)
  })

  it('refuses an Ollama with no models, which Pi could not use', async () => {
    await expect(addOllamaToPiModels([], agentDir)).resolves.toMatchObject({ outcome: 'failed' })
  })
})
