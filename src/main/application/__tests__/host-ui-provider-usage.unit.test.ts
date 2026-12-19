import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { ProviderUsageService } from '../../ports/provider-usage-service'
import { getHostUiProviderUsage } from '../host-ui-provider-operation'

function answer(args: readonly unknown[]) {
  const read = vi.fn(() => Effect.succeed(null))
  const result = Effect.runPromise(
    getHostUiProviderUsage(args).pipe(
      Effect.provideService(ProviderUsageService, ProviderUsageService.of({ read })),
    ),
  )
  return { read, result }
}

describe('providers:get-usage', () => {
  it.each([
    [['openai-codex'], {}],
    [['openai-codex', undefined], {}],
    [['openai-codex', { refresh: true }], { refresh: true }],
  ])('reads %j with options %j', async (args, options) => {
    const { read, result } = answer(args)
    await expect(result).resolves.toBeNull()
    expect(read).toHaveBeenCalledWith('openai-codex', options)
  })

  it.each([[[]], [['']], [['openai-codex', { refresh: 'yes' }]], [['openai-codex', {}, 'extra']]])(
    'refuses %j',
    async (args) => {
      const { read, result } = answer(args)
      await expect(result).rejects.toThrow()
      expect(read).not.toHaveBeenCalled()
    },
  )
})
