/** The model policy double: unknown projects and restricted providers are refused. */
import * as Effect from 'effect/Effect'
import type { ParallelWaggleAdmissionShape } from '../../../ports/parallel-waggle-admission'
import type { World } from './parallel-waggle.test-support'

export function makeAdmission(world: World) {
  const shape: ParallelWaggleAdmissionShape = {
    projectAvailable: (projectPath) => Effect.succeed(projectPath.startsWith('/projects/')),
    checkModel: ({ model }) =>
      Effect.sync(() => {
        if (model.startsWith('auto/')) {
          return {
            status: 'refused',
            code: 'model-unavailable',
            message: 'Auto is virtual.',
          } as const
        }
        const provider = model.split('/')[0] ?? ''
        if (world.restrictedProviders.has(provider)) {
          return {
            status: 'refused',
            code: 'model-provider-restricted',
            message: `Provider ${provider} is restricted.`,
          } as const
        }
        return { status: 'ok', contextWindow: world.contextWindow } as const
      }),
  }
  return shape
}
