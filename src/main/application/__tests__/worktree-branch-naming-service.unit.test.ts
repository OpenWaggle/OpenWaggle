import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  SessionTitleGenerator,
  type SessionTitleGeneratorShape,
} from '../../ports/session-title-generator'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { generateSemanticWorktreeBranch } from '../worktree-branch-naming-service'

const TEST_MODEL = SupportedModelId('anthropic/claude-sonnet-4-6')

function settingsService(overrides: Partial<Settings> = {}) {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...overrides }
  return {
    get: () => Effect.succeed(settings),
    update: () => Effect.void,
    initialize: () => Effect.void,
    flushForTests: () => Effect.void,
  } satisfies SettingsServiceShape
}

describe('generateSemanticWorktreeBranch', () => {
  it('returns null when naming mode is off', async () => {
    const generate = vi.fn<SessionTitleGeneratorShape['generate']>()
    const result = await Effect.runPromise(
      generateSemanticWorktreeBranch({
        projectPath: '/repo',
        sessionModel: TEST_MODEL,
        promptText: 'Fix sidebar overlap',
      }).pipe(
        Effect.provideService(
          SettingsService,
          settingsService({ worktreeBranchNamingMode: 'off' }),
        ),
        Effect.provideService(SessionTitleGenerator, { generate }),
      ),
    )

    expect(result).toBeNull()
    expect(generate).not.toHaveBeenCalled()
  })

  it('prefixes generated branch in prefix mode and when custom instructions are empty', async () => {
    const generate = vi
      .fn<SessionTitleGeneratorShape['generate']>()
      .mockReturnValue(
        Effect.succeed({ text: '{"branch":"fix-sidebar-overlap"}', modelRef: TEST_MODEL }),
      )

    const result = await Effect.runPromise(
      generateSemanticWorktreeBranch({
        projectPath: '/repo',
        sessionModel: TEST_MODEL,
        promptText: 'Fix sidebar overlap',
      }).pipe(
        Effect.provideService(
          SettingsService,
          settingsService({
            worktreeBranchNamingMode: 'custom',
            worktreeBranchPrefix: 'team',
            worktreeBranchCustomInstructions: '   ',
          }),
        ),
        Effect.provideService(SessionTitleGenerator, { generate }),
      ),
    )

    expect(result).toBe('team/fix-sidebar-overlap')
  })

  it('keeps custom branch format when custom instructions are configured', async () => {
    const generate = vi
      .fn<SessionTitleGeneratorShape['generate']>()
      .mockReturnValue(
        Effect.succeed({ text: '{"branch":"fix/sidebar-overlap"}', modelRef: TEST_MODEL }),
      )

    const result = await Effect.runPromise(
      generateSemanticWorktreeBranch({
        projectPath: '/repo',
        sessionModel: TEST_MODEL,
        promptText: 'Fix sidebar overlap',
      }).pipe(
        Effect.provideService(
          SettingsService,
          settingsService({
            worktreeBranchNamingMode: 'custom',
            worktreeBranchPrefix: 'ow',
            worktreeBranchCustomInstructions: 'Use Conventional Commit prefixes like feat/ or fix/',
          }),
        ),
        Effect.provideService(SessionTitleGenerator, { generate }),
      ),
    )

    expect(result).toBe('fix/sidebar-overlap')
  })
})
