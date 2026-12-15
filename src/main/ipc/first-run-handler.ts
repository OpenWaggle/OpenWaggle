/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md): the desktop
 * window probes for a local Ollama, connects it, and writes the sample project itself.
 */
import { SchemaParse } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import {
  connectOllamaOperation,
  detectOllamaOperation,
  prepareSampleProjectOperation,
} from '../application/first-run-setup-operations'
import { typedHandle } from './typed-ipc'

/** As many names as `/api/tags` may report, each a short non-empty string. */
const MAX_OLLAMA_MODELS = 64
const MAX_MODEL_NAME_LENGTH = 200

const decodeModels = SchemaParse.decodeUnknownEffect(
  Schema.Array(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_MODEL_NAME_LENGTH)),
  ).check(Schema.isMaxLength(MAX_OLLAMA_MODELS)),
)

export function registerFirstRunHandlers() {
  typedHandle('first-run:detect-ollama', () => detectOllamaOperation())

  typedHandle('first-run:connect-ollama', (_event, rawModels: unknown) =>
    Effect.flatMap(decodeModels(rawModels), (models) => connectOllamaOperation(models)),
  )

  typedHandle('first-run:prepare-sample-project', () => prepareSampleProjectOperation())
}
