import type { OllamaConnectOutcome, OllamaDetection } from '@shared/types/first-run'
import { Context, type Effect } from 'effect'

/**
 * What the Welcome screen's first-run checklist finds on this machine and sets up in one click
 * (docs/specs/first-run-checklist.md). Only the desktop window offers it.
 */
export interface FirstRunSetupShape {
  /** Whether a local Ollama server answers on its default port. Never fails. */
  readonly detectOllama: () => Effect.Effect<OllamaDetection>
  /** Adds Ollama's models to Pi's `models.json`; never overwrites an existing entry. Never fails. */
  readonly connectOllama: (models: readonly string[]) => Effect.Effect<OllamaConnectOutcome>
  /** Writes the bundled sample project where missing and returns its folder. */
  readonly prepareSampleProject: () => Effect.Effect<string, Error>
}

export class FirstRunSetup extends Context.Service<FirstRunSetup, FirstRunSetupShape>()(
  '@openwaggle/FirstRunSetup',
) {}
