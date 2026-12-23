/**
 * ParallelWaggleAdmission on the Host (ADR 0100): the project folder exists, and a model is in the
 * project's catalog, is a physical model, and passes the project's provider restrictions (ADR 0071).
 */
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  ParallelWaggleAdmission,
  type ParallelWaggleModelCheck,
} from '../ports/parallel-waggle-admission'
import { ProviderService } from '../ports/provider-service'
import { SettingsService } from '../services/settings-service'
import { sessionModelSwitchRefusal } from '../application/project-provider-restriction'
import { validateRequiredProjectPath } from '../utils/project-path-validation'

export const HostParallelWaggleAdmissionLive: Layer.Layer<
  ParallelWaggleAdmission,
  never,
  ProviderService | SettingsService
> = Layer.effect(
  ParallelWaggleAdmission,
  Effect.gen(function* () {
    const providers = yield* ProviderService
    const settings = yield* SettingsService
    return ParallelWaggleAdmission.of({
      projectAvailable: (projectPath) =>
        validateRequiredProjectPath(projectPath).pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(false)),
        ),
      checkModel: ({ model, projectPath }) =>
        Effect.gen(function* () {
          const unavailable = {
            status: 'refused',
            code: 'model-unavailable',
            message: `The model ${model} is not available. The virtual Auto model cannot run an Attempt.`,
          } as const satisfies ParallelWaggleModelCheck
          const capabilities = yield* providers
            .getProviderForModel(model, projectPath)
            .pipe(Effect.catch(() => Effect.succeed(null)))
          const entry = capabilities?.models.find((candidate) => candidate.id === model)
          if (entry === undefined || entry.virtual === true || !entry.available) return unavailable
          const refusal = yield* sessionModelSwitchRefusal({
            model,
            projectPath,
            settings: yield* settings.get(),
          })
          if (refusal !== null) {
            return {
              status: 'refused',
              code: 'model-provider-restricted',
              message: refusal,
            } as const satisfies ParallelWaggleModelCheck
          }
          return { status: 'ok', contextWindow: entry.contextWindow } as const
        }).pipe(Effect.orDie),
    })
  }),
)
