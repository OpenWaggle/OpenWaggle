import type { Message } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { SessionContentTree, SessionNode } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import { BOUNDED_TOOL_OUTPUT, type SessionRepositoryShape } from '../ports/session-repository'

export interface PersistedRunResourceNodes {
  readonly resourceMessages: readonly Message[]
  readonly resourceNodeIds: Readonly<Record<string, string>>
  readonly resourceBranchIds: Readonly<Record<string, string | null>>
}

export interface PersistedRunNodes {
  readonly tree: SessionContentTree | null
  readonly addedNodes: readonly SessionNode[]
}

const NO_PERSISTED_RUN_NODES: PersistedRunNodes = { tree: null, addedNodes: [] }

/**
 * The tree one snapshot persistence pass left, and the message-bearing nodes it added. Only node
 * identities are compared with the tree read before the pass, so both trees are read with
 * bounded tool output. Read whole, each held every image the Session's tools had ever read. The
 * added nodes are then read whole, because the Run's resources are captured from their output.
 *
 * A failed read is reported to `onReadFailure` and leaves the Run without resources to capture.
 * Its snapshot is already saved. The tree is still returned when only the read of the added
 * nodes failed, because the Run's checkpoint is anchored to a node of it.
 */
export function loadPersistedRunNodes(input: {
  readonly sessions: SessionRepositoryShape
  readonly sessionId: SessionId
  readonly existingTree: SessionContentTree | null
  readonly onReadFailure: (error: unknown) => void
}) {
  const reportedAs =
    <Fallback>(fallback: Fallback) =>
    (error: unknown) =>
      Effect.sync(() => {
        input.onReadFailure(error)
        return fallback
      })
  return Effect.gen(function* () {
    const tree = yield* input.sessions.getTree(input.sessionId, BOUNDED_TOOL_OUTPUT)
    if (!tree) return NO_PERSISTED_RUN_NODES
    const existingNodeIds = new Set(
      (input.existingTree?.nodes ?? []).map((node) => String(node.id)),
    )
    const addedNodeIds = tree.nodes.flatMap((node) =>
      node.message === undefined || existingNodeIds.has(String(node.id)) ? [] : [String(node.id)],
    )
    const addedNodes = yield* input.sessions
      .getResourceProjectionNodes(input.sessionId, addedNodeIds)
      .pipe(Effect.catch(reportedAs<readonly SessionNode[]>([])))
    const nodes: PersistedRunNodes = { tree, addedNodes }
    return nodes
  }).pipe(Effect.catch(reportedAs(NO_PERSISTED_RUN_NODES)))
}

/**
 * Map the message-bearing nodes one snapshot persistence pass introduced. Resource provenance
 * must use these stable transcript identities rather than transient message ids returned by the
 * runtime kernel.
 */
export function mapPersistedRunResourceNodes(addedNodes: readonly SessionNode[]) {
  const resourceNodes = addedNodes
    .filter((node) => node.message !== undefined)
    .sort((left, right) => left.createdOrder - right.createdOrder)

  return {
    resourceMessages: resourceNodes.flatMap((node) => (node.message ? [node.message] : [])),
    resourceNodeIds: Object.fromEntries(
      resourceNodes.flatMap((node) =>
        node.message ? [[String(node.message.id), String(node.id)]] : [],
      ),
    ),
    resourceBranchIds: Object.fromEntries(
      resourceNodes.flatMap((node) =>
        node.message ? [[String(node.message.id), node.branchId ?? null]] : [],
      ),
    ),
  }
}
