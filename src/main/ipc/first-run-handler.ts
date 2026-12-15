/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md). Finding Ollama,
 * writing Pi's `models.json` and the sample project act on the computer where the work lives, so
 * the Session Host answers them (ADR 0079) and the window relays each.
 */
import { hostHandle } from './typed-ipc'

export function registerFirstRunHandlers() {
  hostHandle('first-run:detect-ollama')
  hostHandle('first-run:connect-ollama')
  hostHandle('first-run:prepare-sample-project')
}
