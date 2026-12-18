import type { Message } from '@shared/types/agent'
import { MessageId, SessionNodeId, SupportedModelId, ToolCallId } from '@shared/types/brand'
import type { SessionNode } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProjectionRepositoryError } from '../../errors'
import { AgentKernelService, type AgentKernelServiceShape } from '../../ports/agent-kernel-service'
import { ProviderService, type ProviderServiceShape } from '../../ports/provider-service'
import {
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../ports/session-projection-repository'
import {
  BOUNDED_TOOL_OUTPUT,
  type PersistSessionSnapshotInput,
  SessionRepository,
  type SessionRepositoryShape,
} from '../../ports/session-repository'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { executeAgentRun } from '../agent-run-service'
import {
  runServiceBranchId,
  runServiceKernelResult,
  runServiceSession,
  runServiceSessionId,
  runServiceSessionTree,
} from './agent-run-service.test-utils'
import { EmptyExtensionRuntimeLayer } from './extension-runtime-test-layer'

const model = SupportedModelId('openai/gpt-5.4')
const persistSnapshotMock = vi.fn()
const anchorMock = vi.fn()
const recordAnchor: SessionProjectionRepositoryShape['setTurnCheckpointAnchor'] = (
  _sessionId,
  _runId,
  nodeId,
) =>
  Effect.sync(() => {
    anchorMock(nodeId)
  })
let treeReadCount = 0

interface RunServiceFakes {
  readonly getSession: SessionProjectionRepositoryShape['getOptional']
  readonly getTree: SessionRepositoryShape['getTree']
  readonly getResourceProjectionNodes?: SessionRepositoryShape['getResourceProjectionNodes']
}

function testLayer(fakes: RunServiceFakes) {
  return Layer.mergeAll(
    Layer.succeed(
      SessionProjectionRepository,
      SessionProjectionRepository.of(
        fromPartial<SessionProjectionRepositoryShape>({
          getOptional: fakes.getSession,
          setTurnCheckpointAnchor: recordAnchor,
        }),
      ),
    ),
    Layer.succeed(
      ProviderService,
      ProviderService.of(
        fromPartial<ProviderServiceShape>({
          isKnownModel: () => Effect.succeed(true),
        }),
      ),
    ),
    Layer.succeed(
      SettingsService,
      SettingsService.of(
        fromPartial<SettingsServiceShape>({
          get: () => Effect.succeed(DEFAULT_SETTINGS),
        }),
      ),
    ),
    Layer.succeed(
      SessionRepository,
      SessionRepository.of(
        fromPartial<SessionRepositoryShape>({
          getTree: fakes.getTree,
          getResourceProjectionNodes:
            fakes.getResourceProjectionNodes ?? (() => Effect.succeed([])),
          clearInterruptedRuns: () => Effect.void,
          recordActiveRun: () => Effect.void,
          persistSnapshot: (input: PersistSessionSnapshotInput) =>
            Effect.sync(() => {
              persistSnapshotMock(input)
            }),
          clearActiveRun: () => Effect.void,
        }),
      ),
    ),
    Layer.succeed(
      AgentKernelService,
      AgentKernelService.of(
        fromPartial<AgentKernelServiceShape>({
          run: () => Effect.succeed(runServiceKernelResult(model)),
        }),
      ),
    ),
    EmptyExtensionRuntimeLayer,
  )
}

function runInput(runId: string) {
  return {
    sessionId: runServiceSessionId,
    runId,
    payload: { text: 'Implement the next slice', attachments: [] },
    model,
    signal: new AbortController().signal,
    onEvent: () => undefined,
  }
}

function treeNode(id: string, createdOrder: number, message?: Message) {
  const node: SessionNode = {
    id: SessionNodeId(id),
    sessionId: runServiceSessionId,
    parentId: null,
    piEntryType: 'message',
    kind: message ? 'assistant_message' : 'custom',
    timestampMs: createdOrder,
    createdOrder,
    pathDepth: 0,
    branchId: runServiceBranchId,
    ...(message ? { role: message.role, message } : {}),
    contentJson: '{}',
    metadataJson: '{}',
  }
  return node
}

function toolResultMessage(id: string, result: string) {
  const message: Message = {
    id: MessageId(id),
    role: 'assistant',
    parts: [
      {
        type: 'tool-result',
        toolResult: {
          id: ToolCallId('call-1'),
          name: 'read',
          args: {},
          result,
          isError: false,
          duration: 1,
        },
      },
    ],
    createdAt: 3,
  }
  return message
}

describe('executeAgentRun resource provenance', () => {
  beforeEach(() => {
    treeReadCount = 0
    persistSnapshotMock.mockReset()
    anchorMock.mockReset()
  })

  it('keeps a persisted run successful when the provenance refresh fails', async () => {
    const result = await Effect.runPromise(
      executeAgentRun(runInput('run-provenance-read-failure')).pipe(
        Effect.provide(
          testLayer({
            getSession: () => Effect.succeed(runServiceSession),
            getTree: () => {
              treeReadCount += 1
              return treeReadCount === 3
                ? Effect.fail(
                    new SessionProjectionRepositoryError({
                      operation: 'get-tree',
                      cause: new Error('database temporarily unavailable'),
                    }),
                  )
                : Effect.succeed(runServiceSessionTree)
            },
          }),
        ),
      ),
    )

    expect(result).toMatchObject({
      outcome: 'success',
      resourceMessages: [],
      resourceNodeIds: {},
      resourceBranchIds: {},
    })
    expect(persistSnapshotMock).toHaveBeenCalledOnce()
    expect(treeReadCount).toBe(3)
  })

  it('reads its Session and trees with bounded tool output and only the nodes it added whole', async () => {
    // A Run read its whole Session four times and held one copy until it ended: every image its
    // tools had ever read, at twice its size per read.
    const reads: unknown[] = []
    const wholeNodeReads: (readonly string[])[] = []
    const earlier = treeNode('earlier-result', 1, toolResultMessage('earlier-result', 'bounded'))
    const added = treeNode('added-result', 3, toolResultMessage('added-result', 'bounded'))
    const addedWhole = treeNode('added-result', 3, toolResultMessage('added-result', 'whole'))
    const before = { ...runServiceSessionTree, nodes: [earlier] }
    const after = { ...runServiceSessionTree, nodes: [earlier, treeNode('audit', 2), added] }

    const result = await Effect.runPromise(
      executeAgentRun(runInput('run-bounded-reads')).pipe(
        Effect.provide(
          testLayer({
            getSession: (_sessionId, read) => {
              reads.push(read)
              return Effect.succeed(runServiceSession)
            },
            getTree: (_sessionId, read) => {
              reads.push(read)
              return Effect.succeed(persistSnapshotMock.mock.calls.length === 0 ? before : after)
            },
            getResourceProjectionNodes: (_sessionId, nodeIds) => {
              wholeNodeReads.push(nodeIds)
              return Effect.succeed([addedWhole])
            },
          }),
        ),
      ),
    )

    expect(reads).toEqual([
      BOUNDED_TOOL_OUTPUT,
      BOUNDED_TOOL_OUTPUT,
      BOUNDED_TOOL_OUTPUT,
      BOUNDED_TOOL_OUTPUT,
    ])
    expect(wholeNodeReads).toEqual([['added-result']])
    expect(result).toMatchObject({
      outcome: 'success',
      resourceMessages: [addedWhole.message],
      resourceNodeIds: { 'added-result': 'added-result' },
      resourceBranchIds: { 'added-result': runServiceBranchId },
    })
  })

  it('anchors the checkpoint to the saved tree when only the read of the added nodes fails', async () => {
    // Saving renamed the Run's assistant entry (ADR 0049): the snapshot's id names another
    // Session's node, so the anchor must come from the saved tree even without the added nodes.
    const renamed = treeNode('renamed-assistant', 0, toolResultMessage('renamed-assistant', 'x'))

    const result = await Effect.runPromise(
      executeAgentRun(runInput('run-added-nodes-read-failure')).pipe(
        Effect.provide(
          testLayer({
            getSession: () => Effect.succeed(runServiceSession),
            getTree: () =>
              Effect.succeed({
                ...runServiceSessionTree,
                nodes: persistSnapshotMock.mock.calls.length === 0 ? [] : [renamed],
              }),
            getResourceProjectionNodes: () =>
              Effect.fail(
                new SessionProjectionRepositoryError({
                  operation: 'getSessionResourceProjectionNodes',
                  cause: new Error('database temporarily unavailable'),
                }),
              ),
          }),
        ),
      ),
    )

    expect(result).toMatchObject({ outcome: 'success', resourceMessages: [] })
    expect(anchorMock).toHaveBeenCalledExactlyOnceWith('renamed-assistant')
  })
})
