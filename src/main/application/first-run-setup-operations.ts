/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md). Connecting Ollama
 * counts as connecting a provider for the onboarding report, exactly like saving an API key or
 * finishing a sign-in; the sample project counts as a project when the window opens it, through
 * the same settings write that opens every other folder.
 */
import * as Effect from 'effect/Effect'
import { FirstRunSetup } from '../ports/first-run-setup'
import { recordUsageStatisticsObservation } from './usage-statistics-recording'

export function detectOllamaOperation() {
  return Effect.gen(function* () {
    const setup = yield* FirstRunSetup
    return yield* setup.detectOllama()
  })
}

export function connectOllamaOperation(models: readonly string[]) {
  return Effect.gen(function* () {
    const setup = yield* FirstRunSetup
    const outcome = yield* setup.connectOllama(models)
    if (outcome.outcome === 'connected') {
      yield* recordUsageStatisticsObservation({ kind: 'provider-connected' })
    }
    return outcome
  })
}

export function prepareSampleProjectOperation() {
  return Effect.gen(function* () {
    const setup = yield* FirstRunSetup
    return yield* setup.prepareSampleProject()
  })
}
