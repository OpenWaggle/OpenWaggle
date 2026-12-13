import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  ActiveProjectChangeService,
  type ActiveProjectChangeServiceShape,
} from '../ports/active-project-change-service'
import {
  reconcileTrustedMainExtensionsForProject,
  type TrustedMainActivationBaseServices,
} from './extension-trusted-main-activation-service'

export const ActiveProjectChangeServiceLive = Layer.effect(
  ActiveProjectChangeService,
  Effect.gen(function* () {
    const services = yield* Effect.context<TrustedMainActivationBaseServices>()
    const runTrustedMainReconciliation = Effect.runPromiseWith(services)
    const reconcileTrustedMainExtensions: ActiveProjectChangeServiceShape['reconcileTrustedMainExtensions'] =
      (projectPath) =>
        Effect.promise(() =>
          runTrustedMainReconciliation(
            reconcileTrustedMainExtensionsForProject(projectPath).pipe(
              Effect.provideService(
                ActiveProjectChangeService,
                ActiveProjectChangeService.of({ reconcileTrustedMainExtensions }),
              ),
              Effect.asVoid,
            ),
          ),
        )

    return ActiveProjectChangeService.of({ reconcileTrustedMainExtensions })
  }),
)
