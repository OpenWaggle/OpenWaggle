import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeChildProcesses } from '../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../test-support/platform-file-system'

interface SpawnedCall {
  readonly command: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string | undefined>> | undefined
}

const hoisted = vi.hoisted(() => {
  const spawned: SpawnedCall[] = []
  return {
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    replies: new Map<string, { readonly code?: number; readonly stdout?: string }>(),
    spawned,
  }
})

vi.mock('../../gui-runtime', () => ({
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      hoisted.handlers.set(channel, handler)
    },
    on: () => undefined,
  },
}))

const { registerGithubStarHandlers } = await import('../github-star-handler')

function invoke(channel: string) {
  const handler = hoisted.handlers.get(channel)
  if (!handler) throw new Error(`${channel} is not registered`)
  return Promise.resolve(handler({}))
}

beforeEach(() => {
  hoisted.handlers.clear()
  hoisted.replies.clear()
  hoisted.spawned.length = 0
  installFakeChildProcesses(({ command, args, env }) => {
    hoisted.spawned.push({ command, args, env })
    const reply = hoisted.replies.get([command, ...args].join(' '))
    if (!reply) return { code: 1, stderr: 'not found' }
    return { code: reply.code ?? 0, stdout: reply.stdout ?? '' }
  })
  registerGithubStarHandlers()
})

afterEach(() => {
  restoreNodePlatformServices()
})

describe('github-star IPC handlers', () => {
  it.each([
    {
      channel: 'github-star:check',
      command: 'gh api --hostname github.com user/starred/OpenWaggle/OpenWaggle',
      succeeds: true,
      expected: { starred: true },
    },
    {
      channel: 'github-star:check',
      command: 'gh api --hostname github.com user/starred/OpenWaggle/OpenWaggle',
      succeeds: false,
      expected: { starred: false },
    },
    {
      channel: 'github-star:star',
      command: 'gh api --hostname github.com --method PUT user/starred/OpenWaggle/OpenWaggle',
      succeeds: true,
      expected: { starred: true },
    },
    {
      channel: 'github-star:star',
      command: 'gh api --hostname github.com --method PUT user/starred/OpenWaggle/OpenWaggle',
      succeeds: false,
      expected: { starred: false },
    },
  ])(
    '$channel returns $expected when gh succeeds=$succeeds',
    async ({ channel, command, succeeds, expected }) => {
      if (succeeds) hoisted.replies.set(command, { code: 0 })

      await expect(invoke(channel)).resolves.toEqual(expected)
      expect(hoisted.spawned).toHaveLength(1)
      expect(hoisted.spawned[0]?.env ?? {}).not.toHaveProperty('GH_TOKEN')
    },
  )
})
