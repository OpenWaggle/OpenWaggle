import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import { TerminalEventSink } from '../ports/terminal-event-sink'
import { TerminalOwnershipJournal } from '../ports/terminal-ownership-journal'
import { TerminalService } from '../ports/terminal-service'
import { makeConnectionTerminalEventSink } from './connection-terminal-event-sink'
import type { createHostTerminalService } from './terminal/host-terminal-service-factory'
import { makeLazyTerminalService } from './terminal/terminal-lazy-service'
import { makeTerminalJournalWriter } from './terminal/terminal-ownership-roots'

type HostTerminalService = ReturnType<typeof createHostTerminalService>

/**
 * The Session Host's terminals (ADR 0079): the PTY service and the sink that streams its events
 * to desktop connections. The main bundle is one file, so the terminal code loads with the Host.
 * What waits for the first call that needs a terminal is making the service: its history store,
 * PTY runner and process inspector, and evaluating the factory module that names the app version
 * and history directory. A Host that never opens a terminal makes none of them. With a terminal
 * journal, it records the shells it owns so a later Host can tell they may still run.
 */
export const NodePtyTerminalServiceLive = Layer.effectContext(
  Effect.gen(function* () {
    let created: HostTerminalService | null = null
    let creating: Promise<HostTerminalService> | null = null
    const sink = makeConnectionTerminalEventSink({
      acknowledgeOutput: (ack) => {
        if (created === null) return
        void Effect.runPromise(
          created.acknowledgeOutput(
            ack.ownerKey,
            ack.terminalId,
            ack.outputGeneration,
            ack.endOffset,
          ),
        ).catch(() => undefined)
      },
    })
    const journal = yield* Effect.serviceOption(TerminalOwnershipJournal)
    const writer = Option.isSome(journal) ? makeTerminalJournalWriter(journal.value) : null
    const firstRevision = Date.now()
    const create = () => {
      creating ??= import('./terminal/host-terminal-service-factory').then((core) => {
        created = core.createHostTerminalService(sink, {
          initialActivityRevision: firstRevision,
          onRecordChanged: sink.publishActivity,
          ...(writer === null ? {} : { onRootsChanged: writer.write }),
        })
        return created
      })
      return creating
    }
    // The inspector interval and pending history writes belong to this
    // service's lifetime, so they stop when the runtime disposes, and the
    // journal records the clean close before the database does.
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        const service = await creating?.catch(() => null)
        await service?.dispose()
        await writer?.drain()
      }),
    )
    const service = makeLazyTerminalService({
      created: () => created,
      creating: () => creating,
      create,
      emptyActivity: { revision: firstRevision, summaries: [], truncated: false },
    })
    return Context.make(TerminalService, service).pipe(Context.add(TerminalEventSink, sink))
  }),
)
