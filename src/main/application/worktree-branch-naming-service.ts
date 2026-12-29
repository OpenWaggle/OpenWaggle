import { SESSION_TITLE_MODEL_AUTOMATIC, SESSION_TITLE_MODEL_OFF } from '@shared/session-title-model'
import type { SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import {
  buildWorktreeBranchNamePrompt,
  parseGeneratedBranchName,
} from '../domain/worktree-naming/worktree-branch-naming'
import { createLogger } from '../logger'
import { SessionTitleGenerator } from '../ports/session-title-generator'
import { SettingsService } from '../services/settings-service'
import {
  enabledTitleModel,
  titleRequestWithinProviderRestrictions,
} from './session-title-generation'

const logger = createLogger('worktree-branch-naming')

/**
 * Bounded so LLM branch naming never noticeably delays first-send worktree birth. Because the
 * request runs concurrently with remote fetch and file checkout, fast models usually finish
 * before `git worktree add` completes.
 */
const BRANCH_NAME_REQUEST_TIMEOUT = '4 seconds'

/**
 * Generates a semantic Git branch name from the user's opening prompt using the configured Title
 * model and worktree branch naming settings. Returns `null` when naming is off, Title model is
 * off, provider restrictions block every candidate model, or the request times out / fails.
 */
export function generateSemanticWorktreeBranch(input: {
  readonly projectPath: string
  readonly sessionModel: SupportedModelId | null
  readonly promptText: string
}) {
  return Effect.gen(function* () {
    const promptText = input.promptText.trim()
    if (!promptText) return null

    const settingsService = yield* Effect.serviceOption(SettingsService)
    const generatorOption = yield* Effect.serviceOption(SessionTitleGenerator)
    if (settingsService._tag !== 'Some' || generatorOption._tag !== 'Some') return null

    const settings = yield* settingsService.value.get().pipe(Effect.orElseSucceed(() => null))
    if (!settings || settings.worktreeBranchNamingMode === 'off') return null

    const titleModel = yield* enabledTitleModel().pipe(
      Effect.provideService(SettingsService, settingsService.value),
      Effect.orElseSucceed(() => null),
    )
    if (titleModel === null) return null

    const models = yield* titleRequestWithinProviderRestrictions({
      projectPath: input.projectPath,
      titleModel:
        titleModel === SESSION_TITLE_MODEL_OFF ? SESSION_TITLE_MODEL_AUTOMATIC : titleModel,
      sessionModel: input.sessionModel,
    }).pipe(
      Effect.provideService(SettingsService, settingsService.value),
      Effect.orElseSucceed(() => null),
    )
    if (models === null) return null

    const mode = settings.worktreeBranchNamingMode
    const customInstructions = settings.worktreeBranchCustomInstructions
    const effectiveMode =
      mode === 'custom' && customInstructions.trim().length > 0 ? 'custom' : 'prefix'
    const prefix = settings.worktreeBranchPrefix
    const prompt = buildWorktreeBranchNamePrompt({
      message: promptText,
      mode: effectiveMode,
      prefix,
      customInstructions,
    })

    const response = yield* generatorOption.value
      .generate({
        projectPath: input.projectPath,
        ...models,
        ...prompt,
      })
      .pipe(
        Effect.timeoutOption(BRANCH_NAME_REQUEST_TIMEOUT),
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.debug('Semantic worktree branch generation failed; falling back', {
              projectPath: input.projectPath,
              error: error instanceof Error ? error.message : String(error),
            })
            return { _tag: 'None' } as const
          }),
        ),
      )

    if (response._tag !== 'Some') return null
    return parseGeneratedBranchName(response.value.text, effectiveMode, prefix)
  })
}
