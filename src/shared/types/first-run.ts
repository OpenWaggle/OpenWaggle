/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md): what the desktop
 * window finds on this machine and the one-click steps it offers before the first agent reply.
 */

/** A local Ollama server, probed on its default port. `models` are the names it has pulled. */
export interface OllamaDetection {
  readonly running: boolean
  readonly models: readonly string[]
}

/**
 * What connecting Ollama did: added it to Pi's `models.json`, found it there already, or could
 * not (an unreadable `models.json`, which is never overwritten), with the sentence to show.
 */
export type OllamaConnectOutcome =
  | { readonly outcome: 'connected' }
  | { readonly outcome: 'already-configured' }
  | { readonly outcome: 'failed'; readonly message: string }
