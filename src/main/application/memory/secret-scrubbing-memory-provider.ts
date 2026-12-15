/**
 * The Memory provider every caller in OpenWaggle uses: the active provider, Comb included, behind a
 * wrapper that scrubs secrets from what leaves for it (#622 decision 6). A saved note's text and
 * details and the words of a search are scrubbed; listing and deleting send only IDs and scopes.
 * Callers that tell the agent what was removed (`save_note`) scrub first themselves, so this pass
 * finds nothing left; it holds for every other caller and every provider.
 */
import * as Effect from 'effect/Effect'
import {
  scrubNoteSecrets,
  scrubSecrets,
  type NoteSecretKind,
} from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import type { MemoryProviderShape } from '../../ports/memory-provider'

const logger = createLogger('memory')

/** Names the kinds only: a secret's value is never logged. */
function logRemoved(what: string, removed: readonly NoteSecretKind[]) {
  if (removed.length === 0) return
  logger.info(`Secrets removed from ${what} before the Memory provider`, { removed })
}

export function withSecretScrubbing(provider: MemoryProviderShape) {
  const scrubbing: MemoryProviderShape = {
    ...provider,
    save: (request) =>
      Effect.suspend(() => {
        const scrubbed = scrubNoteSecrets(request.note)
        logRemoved('a note', scrubbed.removed)
        return provider.save({ ...request, note: scrubbed.content })
      }),
    search: (request) =>
      Effect.suspend(() => {
        const query = scrubSecrets(request.query)
        logRemoved('a note search', query.removed)
        return provider.search({ ...request, query: query.text })
      }),
  }
  return scrubbing
}
