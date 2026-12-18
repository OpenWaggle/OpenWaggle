/**
 * The Memory provider every caller uses, whichever one Settings > Memory names (#622 decisions 5
 * and 24): Comb by default, or the Vault provider. One is active at a time, and the setting is read
 * at each operation, so a switch applies to the next one without a restart. Switching moves and
 * copies nothing; Settings > Memory copies notes first, through `provider-switch-copy.ts`.
 *
 * `kind` reports the provider the latest operation used, read as a getter, so wrap this provider
 * only in ways that keep the object: spreading it would freeze `kind` at that moment.
 */
import type { MemoryProviderChoice } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import type { MemoryProviderError, MemoryProviderShape } from '../../ports/memory-provider'

export interface MemoryProviderSelection {
  /** The provider the setting names now. */
  readonly active: () => Effect.Effect<MemoryProviderChoice, MemoryProviderError>
  readonly providers: Readonly<Record<MemoryProviderChoice, MemoryProviderShape>>
  /** The choice `kind` reports before the first operation; Comb when absent. */
  readonly initial?: MemoryProviderChoice
}

export function selectedMemoryProvider(selection: MemoryProviderSelection) {
  let latest: MemoryProviderChoice = selection.initial ?? 'comb'

  function withActive<A>(
    operation: (provider: MemoryProviderShape) => Effect.Effect<A, MemoryProviderError>,
  ) {
    return selection.active().pipe(
      Effect.flatMap((choice) => {
        latest = choice
        return operation(selection.providers[choice])
      }),
    )
  }

  const provider: MemoryProviderShape = {
    get kind() {
      return selection.providers[latest].kind
    },
    save: (request) => withActive((active) => active.save(request)),
    list: (request) => withActive((active) => active.list(request)),
    search: (request) => withActive((active) => active.search(request)),
    delete: (request) => withActive((active) => active.delete(request)),
    listBySourceSession: (request) => withActive((active) => active.listBySourceSession(request)),
  }
  return provider
}
