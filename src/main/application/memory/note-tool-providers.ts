/**
 * The note tools' `provider` parameter (ADR 0097): offered only when the Run can reach more than
 * one Memory provider, so a Run with Comb alone pays nothing for it in the prompt. `search_notes`
 * lists every provider that is on; `save_note` only those it can write to.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import type { AgentKernelMemoryTool } from '../../ports/agent-kernel-memory'
import { MemoryProviderDirectory } from '../../ports/memory-providers'

const logger = createLogger('memory')

/** A provider as the note tools name it. */
export interface NoteToolProvider {
  readonly key: string
  readonly name: string
  readonly readOnly: boolean
  readonly scopes: readonly NoteScope['kind'][]
}

/** The providers that keep one of `reads`, when there is more than one; else none. */
export function choosableProviders(
  providers: readonly NoteToolProvider[] | undefined,
  reads: readonly NoteScope[],
) {
  const reachable = (providers ?? []).filter((provider) =>
    reads.some((scope) => provider.scopes.includes(scope.kind)),
  )
  return reachable.length > 1 ? reachable : []
}

/** `parameters` with `provider` naming each of `providers`; as they are when there is no choice. */
export function withProviderParameter(
  parameters: AgentKernelMemoryTool['parameters'],
  providers: readonly NoteToolProvider[],
  purpose: string,
) {
  if (providers.length === 0) return parameters
  const withProvider: AgentKernelMemoryTool['parameters'] = {
    ...parameters,
    properties: { ...parameters.properties, provider: providerParameter(providers, purpose) },
  }
  return withProvider
}

function providerParameter(providers: readonly NoteToolProvider[], purpose: string) {
  const named = providers
    .map(
      (provider) => `"${provider.key}" (${provider.name}${provider.readOnly ? ', read-only' : ''})`,
    )
    .join(', ')
  return {
    type: 'string',
    enum: providers.map((provider) => provider.key),
    description: `${purpose} One of: ${named}.`,
  } as const
}

/** The provider's name for a result line, when several are on. */
export function providerNames(providers: readonly NoteToolProvider[]) {
  return new Map(providers.map((provider) => [provider.key, provider.name]))
}

/** The providers a save may name: more than one that can be written to, or none. */
export function writableProviders(
  providers: readonly NoteToolProvider[] | undefined,
  scope: NoteScope,
) {
  const writable = choosableProviders(providers, [scope]).filter((provider) => !provider.readOnly)
  return writable.length > 1 ? writable : []
}

/** The provider the agent named, checked against `offered`, or why it cannot be used. */
export function chosenNoteToolProvider(
  offered: readonly NoteToolProvider[],
  named: string | undefined,
) {
  if (named === undefined) return { ok: true, providerKey: undefined } as const
  if (offered.some((provider) => provider.key === named)) {
    return { ok: true, providerKey: named } as const
  }
  return {
    ok: false,
    reason:
      offered.length === 0
        ? 'There is only one place for notes here, so leave "provider" out.'
        : `"provider" must be one of ${offered.map((provider) => provider.key).join(', ')}.`,
  } as const
}

/** The providers that are on, for the note tools; none when unknown or unreadable. */
export function loadNoteToolProviders() {
  return Effect.gen(function* () {
    const directory = yield* Effect.serviceOption(MemoryProviderDirectory)
    if (Option.isNone(directory)) return undefined
    return yield* directory.value.enabled().pipe(
      Effect.map((providers) =>
        providers.map(({ key, name, readOnly, scopes }) => {
          const provider: NoteToolProvider = { key, name, readOnly, scopes }
          return provider
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('The Memory providers that are on could not be read', {
            error: error.message,
          })
          return undefined
        }),
      ),
    )
  })
}
