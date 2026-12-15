import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { appPaths } from '../../desktop-shell/app-paths'
import { FirstRunSetup } from '../../ports/first-run-setup'
import { addOllamaToPiModels } from '../pi/pi-models-config-ollama'
import { detectOllama } from './ollama-detection'
import { prepareSampleProject } from './sample-project'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/** The desktop window's first-run setup: a local probe, Pi's `models.json`, and its data folder. */
export const FirstRunSetupLive = Layer.succeed(FirstRunSetup, {
  detectOllama: () => Effect.promise(() => detectOllama((url, init) => fetch(url, init))),
  connectOllama: (models) => Effect.promise(() => addOllamaToPiModels(models)),
  prepareSampleProject: () =>
    Effect.tryPromise({ try: () => prepareSampleProject(appPaths.userData()), catch: toError }),
})
