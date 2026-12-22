/**
 * Tells the windows that the Memory providers or their notes changed (ADR 0097). An extension that
 * registers or removes a provider, or calls `sdk.memory.notifyChanged` after a file watcher event,
 * raises a registry event; this turns it into a `memory-providers-changed` Host event, which
 * Settings > Memory answers by reading its providers and notes again. A burst (a vault sync that
 * touches many files) is sent as one event per change and provider after a short pause, so the
 * event stream is never flooded. An open Session is not told: it sees the notes at its next Run or
 * search, and its opening stays as it began.
 */
import type {
  ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistryShape,
} from '../../ports/extension-memory-provider-registry'
import { publishSessionHostEvent } from '../../session-host/session-host-events'

const COALESCE_MS = 250

export function publishMemoryProviderChanges(
  registry: Pick<ExtensionMemoryProviderRegistryShape, 'subscribe'>,
  coalesceMs: number = COALESCE_MS,
) {
  const pending = new Map<string, ExtensionMemoryProviderChangeEvent>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    const changes = [...pending.values()]
    pending.clear()
    for (const change of changes) {
      publishSessionHostEvent({
        kind: 'memory-providers-changed',
        change: change.kind,
        ...(change.key === undefined ? {} : { providerKey: change.key }),
      })
    }
  }
  const unsubscribe = registry.subscribe((event) => {
    pending.set(`${event.kind}:${event.key ?? ''}`, event)
    timer ??= setTimeout(flush, coalesceMs)
  })
  return () => {
    unsubscribe()
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    pending.clear()
  }
}
