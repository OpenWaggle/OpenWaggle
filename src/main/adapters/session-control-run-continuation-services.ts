import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { EnvironmentIdentity } from '../ports/environment-identity'
import { MemoryActivityLog } from '../ports/memory-activity-log'
import { MemoryProvider } from '../ports/memory-provider'
import { ReplacedNotesStore } from '../ports/replaced-notes-store'
import { SeenNotesStore } from '../ports/seen-notes-store'
import { PiSessionDiscoveryRepository, PiSessionFiles } from '../ports/pi-session-discovery'
import { SessionSettingsRepository } from '../ports/session-settings-repository'
import { SessionTitleRepository } from '../ports/session-title-repository'
import { ThinkingLevelDefaultService } from '../ports/thinking-level-default-service'

/**
 * The services a Run's Pi session refresh reads when the runtime has them (ADR 0051): a discovered
 * Session's first Run takes in its Pi file and continues with its model, thinking level, and name.
 * A runtime without discovery runs without them, as the refresh skips itself. Memory's provider
 * and Environment identity likewise: a runtime without them gives its Runs no Memory (#622), and
 * one without the record of what each Session was shown gives them no live note updates, and
 * one without Settings > Memory's record of note changes does not count their saves, nor one
 * without the record of replaced notes keeps their corrections' replaced notes.
 */
export function captureRunContinuationServices() {
  return Effect.gen(function* () {
    let context = Context.empty()
    const add = <I, S>(tag: Context.Key<I, S>, service: Option.Option<S>) => {
      if (Option.isSome(service)) context = Context.add(context, tag, service.value)
    }
    add(PiSessionDiscoveryRepository, yield* Effect.serviceOption(PiSessionDiscoveryRepository))
    add(PiSessionFiles, yield* Effect.serviceOption(PiSessionFiles))
    add(SessionSettingsRepository, yield* Effect.serviceOption(SessionSettingsRepository))
    add(ThinkingLevelDefaultService, yield* Effect.serviceOption(ThinkingLevelDefaultService))
    add(SessionTitleRepository, yield* Effect.serviceOption(SessionTitleRepository))
    add(MemoryProvider, yield* Effect.serviceOption(MemoryProvider))
    add(EnvironmentIdentity, yield* Effect.serviceOption(EnvironmentIdentity))
    add(SeenNotesStore, yield* Effect.serviceOption(SeenNotesStore))
    add(MemoryActivityLog, yield* Effect.serviceOption(MemoryActivityLog))
    add(ReplacedNotesStore, yield* Effect.serviceOption(ReplacedNotesStore))
    return context
  })
}
