import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { AgentTransportEvent } from '@shared/types/stream'
import * as Effect from 'effect/Effect'
import { HiveAncestry } from '../ports/hive-ancestry'

/** Transport events that start or settle a Run, or park or answer a request for the person. */
const ANCESTOR_TRANSPORT_EVENTS: ReadonlySet<string> = new Set([
  'agent_start',
  'agent_end',
  'agent_interaction_request',
  'agent_interaction_resolved',
])

/** A `notify` interaction parks nothing, so it changes no one's next actor. */
function changesAncestors(event: AgentTransportEvent) {
  if (!ANCESTOR_TRANSPORT_EVENTS.has(event.type)) return false
  if (event.type === 'agent_interaction_request') return event.interaction.kind !== 'notify'
  if (event.type === 'agent_interaction_resolved') return event.kind !== 'notify'
  return true
}

function publishAncestorCatalogRefresh(
  ancestorIds: readonly string[],
  publish: (payload: SessionHostEventPayload) => void,
) {
  for (const ancestorId of ancestorIds) {
    publish({
      kind: 'session-list-changed',
      sessionId: ancestorId,
      change: 'updated',
      catalogOnly: true,
    })
  }
}

/**
 * Whether a Host event may have changed what a Session's ancestors report about it. A Run that
 * started or settled changes their Running Workers and Done-below time (ADR 0065). A request
 * parked or answered, a Delegation state change and an archive change who acts next on the
 * Worker, which its Hive root's sidebar line reports (ADR 0059; ADR 0051, amended 2026-12-22).
 *
 * A Run is created by a Session Control mutation and settles with `run-settled` or
 * `follow-up-started`, each published as `session-state-changed`; `agent_start` and `agent_end`
 * also cover a Run that began or ended outside those paths. A Delegation change and an archive
 * publish a list change. A catalog-only list change is this refresh's own echo, so it never
 * triggers it.
 */
export function mayChangeHiveAncestors(payload: SessionHostEventPayload) {
  if (payload.kind === 'session-state-changed') return true
  if (payload.kind === 'session-list-changed') return payload.catalogOnly !== true
  return payload.kind === 'session-transport' && changesAncestors(payload.event)
}

/**
 * Tells windows to read the catalog entry of every ancestor of a Session that changed, so a
 * parent's row, header and rail dot follow its Workers (ADR 0059, ADR 0065). A catalog-only list
 * change: no Hive query, discovery index or notification reacts to it, and it never triggers
 * itself.
 */
export function refreshHiveAncestors(
  payload: SessionHostEventPayload,
  publish: (payload: SessionHostEventPayload) => void,
) {
  return Effect.gen(function* () {
    if (!mayChangeHiveAncestors(payload) || !('sessionId' in payload)) return
    const ancestry = yield* HiveAncestry
    const ancestors = yield* ancestry.ancestorsOf(payload.sessionId)
    publishAncestorCatalogRefresh(ancestors, publish)
  })
}

/**
 * Resynchronizes every Spawn-lineage ancestor whose Workers currently have a live Run or had a Run
 * updated at or after `since`, after the background subscriber missed Host events.
 */
export function refreshHiveAncestorsSince(
  since: number,
  publish: (payload: SessionHostEventPayload) => void,
) {
  return Effect.gen(function* () {
    const ancestry = yield* HiveAncestry
    const ancestors = yield* ancestry.ancestorsWithWorkerActivitySince(since)
    publishAncestorCatalogRefresh(ancestors, publish)
    return ancestors.length
  })
}
