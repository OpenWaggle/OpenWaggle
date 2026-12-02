import type { SpawnOptions } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentDefinitionCatalogChildEnvironment,
  readBoundAgentDefinitionSources,
} from '../agent-definition-bound-catalog-reader'

/** The environment of every child the reader really spawns, recorded on the way through. */
const spawnedEnvironments = vi.hoisted(() => new Array<unknown>())
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  return {
    ...original,
    spawn: (command: string, args: readonly string[], options: SpawnOptions) => {
      spawnedEnvironments.push(options.env)
      return original.spawn(command, args, options)
    },
  }
})

const roots: string[] = []

afterEach(async () => {
  spawnedEnvironments.length = 0
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

describe('descriptor-bound Agent definition catalog reads', () => {
  it('starts the reader without inheriting arbitrary secrets', () => {
    const environment = agentDefinitionCatalogChildEnvironment()

    expect(environment).not.toHaveProperty('OPENAI_API_KEY')
    expect(Object.keys(environment)).toEqual(expect.arrayContaining(['PATH', 'HOME']))
  })

  it("spawns the reader with the runtime's own variable and no Host secret", async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-secret')
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-agent-catalog-env-'))
    roots.push(root)
    const directory = path.join(root, '.openwaggle', 'agents')
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, 'reviewer.md'), 'Review the change.')

    await readBoundAgentDefinitionSources({ root, directory })

    expect(spawnedEnvironments).toHaveLength(1)
    expect(spawnedEnvironments[0]).toHaveProperty('ELECTRON_RUN_AS_NODE', '1')
    expect(spawnedEnvironments[0]).not.toHaveProperty('OPENAI_API_KEY')
  })

  it('reads a confined catalog through the Windows-compatible path', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-agent-catalog-win32-'))
    roots.push(root)
    const directory = path.join(root, '.openwaggle', 'agents')
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, 'reviewer.md'), 'Review the change.')

    await expect(
      readBoundAgentDefinitionSources({ root, directory, platform: 'win32' }),
    ).resolves.toEqual([{ name: 'reviewer.md', markdown: 'Review the change.' }])
  })

  it('fails closed when the authorized directory is replaced before the bound read', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-agent-catalog-bound-'))
    roots.push(root)
    const project = path.join(root, 'project')
    const directory = path.join(project, '.agents', 'agents')
    const authorized = path.join(project, '.agents', 'agents-authorized')
    const outside = path.join(root, 'outside')
    await Promise.all([fs.mkdir(directory, { recursive: true }), fs.mkdir(outside)])
    await fs.writeFile(path.join(directory, 'safe.md'), 'safe')
    await fs.writeFile(path.join(outside, 'private.md'), 'private')

    await expect(
      readBoundAgentDefinitionSources({
        root: project,
        directory,
        beforeRead: async () => {
          await fs.rename(directory, authorized)
          await fs.symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir')
        },
      }),
    ).rejects.toThrow('catalog read failed')
  })
})
