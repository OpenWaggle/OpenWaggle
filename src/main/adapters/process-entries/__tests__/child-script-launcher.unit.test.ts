import { afterEach, describe, expect, it, vi } from 'vitest'

const spawned: { file: string; args: readonly string[]; env: unknown }[] = []

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  return {
    ...original,
    spawn: (file: string, args: readonly string[], options: { readonly env?: unknown }) => {
      spawned.push({ file, args, env: options.env })
      return {}
    },
  }
})

afterEach(() => {
  spawned.length = 0
  vi.unstubAllEnvs()
})

// The child gets the environment its caller built and the runtime's own variable, never the
// Host's: the embedding child and the bound helpers pass a minimal one with no secrets.
describe('spawnChildScript', () => {
  it('starts the entry by path with its job as one JSON argument and only the given environment', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-secret')
    const { spawnChildScript } = await import('../child-script-launcher')
    const entry = `${process.cwd()}/src/main/adapters/process-entries/pinned-directory-creator-entry.js`

    spawnChildScript(entry, { component: 'a b', mode: 448 }, { env: { PATH: '/usr/bin' } })

    expect(spawned).toEqual([
      {
        file: process.execPath,
        args: [entry.replace(/\.js$/u, '.ts'), '{"component":"a b","mode":448}'],
        env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1' },
      },
    ])
  })
})
