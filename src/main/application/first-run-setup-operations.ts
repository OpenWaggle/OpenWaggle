/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md). Connecting Ollama
 * counts as connecting a provider for the onboarding report, exactly like saving an API key or
 * finishing a sign-in; the sample project counts as a project when the window opens it, through
 * the same settings write that opens every other folder.
 */
import type { OllamaConnectOutcome } from '@shared/types/first-run'
import * as Effect from 'effect/Effect'
import { FirstRunSetup } from '../ports/first-run-setup'
import { recordUsageStatisticsObservation } from './usage-statistics-recording'

export function detectOllamaOperation() {
  return Effect.gen(function* () {
    const setup = yield* FirstRunSetup
    return yield* setup.detectOllama()
  })
}

/** Connects the chat models Ollama reports now; the window sends no names. */
export function connectOllamaOperation() {
  return Effect.gen(function* () {
    const setup = yield* FirstRunSetup
    const detection = yield* setup.detectOllama()
    if (!detection.running) {
      return {
        outcome: 'failed',
        message: 'Ollama is not running. Start it and try again.',
      } satisfies OllamaConnectOutcome
    }
    const outcome = yield* setup.connectOllama(detection.models)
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
