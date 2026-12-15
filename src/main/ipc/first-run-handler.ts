/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md): the desktop
 * window probes for a local Ollama, connects it, and writes the sample project itself.
 */
import {
  connectOllamaOperation,
  detectOllamaOperation,
  prepareSampleProjectOperation,
} from '../application/first-run-setup-operations'
import { typedHandle } from './typed-ipc'

export function registerFirstRunHandlers() {
  typedHandle('first-run:detect-ollama', () => detectOllamaOperation())

  typedHandle('first-run:connect-ollama', () => connectOllamaOperation())

  typedHandle('first-run:prepare-sample-project', () => prepareSampleProjectOperation())
}
