import type { Message } from '@shared/types/agent'
import { MessageId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail, SessionNode } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WaggleConfig } from '@shared/types/waggle'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { type Mock, vi } from 'vitest'
import { SessionProjectionRepositoryError } from '../../errors'
import { PINNED_SESSION_REPOSITORY_STUB } from '../../ports/__tests__/session-projection-pin-stub'
import {
  type AgentKernelRunInput,
  type AgentKernelRunResult,
  AgentKernelService,
} from '../../ports/agent-kernel-service'
import { ProviderService } from '../../ports/provider-service'
import {
  NOTHING_KEPT,
  SessionProjectionRepository,
} from '../../ports/session-projection-repository'
import { type PersistSessionSnapshotInput, SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'
import { EmptyExtensionRuntimeLayer } from './extension-runtime-test-layer'
import { emptySessionCatalogMethods } from './session-repository-test-support'

export const runMock: Mock = vi.fn()
export const persistSnapshotMock: Mock = vi.fn()
export const getTreeMock: Mock = vi.fn()
export const recordActiveRunMock: Mock = vi.fn()
export const clearActiveRunMock: Mock = vi.fn()
export const clearInterruptedRunsMock: Mock = vi.fn()
export const setTurnCheckpointAnchorMock: Mock = vi.fn()

export const sessionId = SessionId('session-1')
export const projectPath = '/tmp/openwaggle-project'
export const selectedModel = SupportedModelId('openai/gpt-5.4')

export const session: SessionDetail = {
  id: sessionId,
  title: 'Existing session',
  projectPath,
  piSessionId: 'pi-session-1',
  piSessionFile: '/tmp/pi-session-1.jsonl',
  messages: [],
  createdAt: 1,
  updatedAt: 2,
}

export const waggleConfig: WaggleConfig = {
  mode: 'sequential',
  agents: [
    {
      label: 'Architect',
      model: SupportedModelId('openai/gpt-5.4'),
      roleDescription: 'Plan the implementation',
      color: 'blue',
    },
    {
      label: 'Reviewer',
      model: SupportedModelId('anthropic/claude-sonnet-4-5'),
      roleDescription: 'Review the implementation',
      color: 'amber',
    },
  ],
  stop: { primary: 'consensus', maxTurnsSafety: 2 },
}

const assistantMessage: Message = {
  id: MessageId('assistant-message-1'),
  role: 'assistant',
  parts: [{ type: 'text', text: 'I inspected the project and found the right path.' }],
  model: selectedModel,
  createdAt: 10,
}

/** What the Run reads: the Session, and the models its project's catalog lacks. */
export const harnessState = {
  session,
  modelsNotInCatalog: new Set<string>(),
  providerRestrictions: DEFAULT_SETTINGS.providerRestrictions,
}

const TestSessionProjectionLayer = Layer.succeed(SessionProjectionRepository, {
  get: () => Effect.sync(() => harnessState.session),
  getOptional: () => Effect.sync(() => harnessState.session),
  list: () => Effect.succeed([]),
  listDetails: () => Effect.succeed([]),
  create: () => Effect.succeed(session),
  delete: () => Effect.succeed(NOTHING_KEPT),
  archive: () => Effect.void,
  unarchive: () => Effect.void,
  listArchived: () => Effect.succeed([]),
  updateTitle: () => Effect.void,
  assignProvisionalTitle: () => Effect.succeed(true),
  setWorktreePlan: () => Effect.void,
  setAuthorizationMode: () => Effect.void,
  listTurnCheckpoints: () => Effect.succeed([]),
  getTurnDiff: () => Effect.succeed(null),
  getTurnDiffFiles: () => Effect.succeed([]),
  listTurnDiffFiles: () => Effect.succeed({}),
  setTurnCheckpointAnchor: (requestedSessionId, turnId, anchorNodeId) =>
    Effect.sync(() => {
      setTurnCheckpointAnchorMock(requestedSessionId, turnId, anchorNodeId)
    }),
  ...PINNED_SESSION_REPOSITORY_STUB,
})

const TestSettingsLayer = Layer.succeed(SettingsService, {
  get: () =>
    Effect.sync(() => ({
      ...DEFAULT_SETTINGS,
      selectedModel,
      providerRestrictions: harnessState.providerRestrictions,
      skillTogglesByProject: {
        [projectPath]: {
          'code-review': false,
        },
      },
    })),
  update: () => Effect.void,
  initialize: () => Effect.void,
  flushForTests: () => Effect.void,
})

/** The nodes of the tree last read, which the nodes a snapshot added are then read from. */
let lastTreeNodes: readonly SessionNode[] = []

const TestSessionLayer = Layer.succeed(SessionRepository, {
  ...emptySessionCatalogMethods,
  list: () => Effect.succeed([]),
  listArchivedBranches: () => Effect.succeed([]),
  getTree: (requestedSessionId) =>
    Effect.suspend(() => {
      const result = getTreeMock(requestedSessionId)
      if (result instanceof SessionProjectionRepositoryError) return Effect.fail(result)
      lastTreeNodes = result?.nodes ?? []
      return Effect.succeed(result)
    }),
  listResourceProjectionPage: () =>
    Effect.succeed({ nodes: [], throughCreatedOrder: null, hasMore: false }),
  getResourceProjectionNodes: (_sessionId, nodeIds) =>
    Effect.sync(() => lastTreeNodes.filter((node) => nodeIds.includes(String(node.id)))),
  getWorkspace: () => Effect.succeed(null),
  persistSnapshot: (input: PersistSessionSnapshotInput) =>
    Effect.sync(() => {
      persistSnapshotMock(input)
    }),
  updateRuntime: () => Effect.void,
  renameBranch: () => Effect.void,
  archiveBranch: () => Effect.void,
  restoreBranch: () => Effect.void,
  updateTreeUiState: () => Effect.void,
  recordActiveRun: (input) =>
    Effect.sync(() => {
      recordActiveRunMock(input)
    }),
  clearActiveRun: (input) =>
    Effect.sync(() => {
      clearActiveRunMock(input)
    }),
  clearInterruptedRuns: (input) =>
    Effect.sync(() => {
      clearInterruptedRunsMock(input)
    }),
  listActiveRunsForRecovery: () => Effect.succeed([]),
  markActiveRunInterrupted: () => Effect.void,
})

const TestAgentKernelLayer = Layer.succeed(AgentKernelService, {
  createSession: () => Effect.fail(new Error('createSession is not used')),
  run: (input: AgentKernelRunInput) =>
    Effect.tryPromise({
      try: async () => {
        runMock(input)
        if (!input.waggle) throw new Error('Expected Waggle run options')
        const meta = {
          agentIndex: 0,
          agentLabel: 'Architect',
          agentColor: 'blue',
          agentModel: selectedModel,
          turnNumber: 0,
          collaborationMode: 'sequential',
          sessionId: 'waggle-session-1',
        } as const
        input.waggle.onWaggleEvent(
          {
            type: 'message_update',
            messageId: 'assistant-node-1',
            role: 'assistant',
            assistantMessageEvent: {
              type: 'text_delta',
              contentIndex: 0,
              delta: 'I inspected',
            },
            timestamp: 10,
            model: meta.agentModel,
          },
          meta,
        )
        input.waggle.onWaggleEvent(
          {
            type: 'custom',
            timestamp: 11,
            name: 'openwaggle.github.issues.summary',
            value: { open: 2 },
            model: meta.agentModel,
          },
          meta,
        )
        input.waggle.onTurnEvent({
          type: 'turn-start',
          turnNumber: 0,
          agentIndex: 0,
          agentLabel: 'Architect',
        })
        input.waggle.onTurnEvent({
          type: 'turn-end',
          turnNumber: 0,
          agentIndex: 0,
          agentLabel: 'Architect',
          agentColor: 'blue',
          agentModel: selectedModel,
        })
        input.waggle.onTurnEvent({
          type: 'collaboration-complete',
          reason: 'Reached maximum turns (1)',
          totalTurns: 1,
        })
        return {
          newMessages: [
            {
              id: MessageId('user-message-1'),
              role: 'user',
              parts: [{ type: 'text', text: 'Review the implementation' }],
              createdAt: 9,
            },
            assistantMessage,
          ],
          piSessionId: 'pi-session-1',
          piSessionFile: '/tmp/pi-session-1.jsonl',
          sessionSnapshot: {
            activeNodeId: 'assistant-node-1',
            nodes: [
              {
                id: 'assistant-node-1',
                parentId: null,
                piEntryType: 'message',
                kind: 'assistant_message',
                role: 'assistant',
                timestampMs: 10,
                contentJson: '{}',
                metadataJson: JSON.stringify({
                  waggle: {
                    agentIndex: 0,
                    agentLabel: 'Architect',
                    agentColor: 'blue',
                    agentModel: 'openai/gpt-5.4',
                    turnNumber: 0,
                    sessionId: meta.sessionId,
                  },
                }),
                pathDepth: 0,
                createdOrder: 0,
              },
            ],
          },
        } satisfies AgentKernelRunResult
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
  getContextUsage: () => Effect.fail(new Error('context usage is not used')),
  listExtensionCommands: () => Effect.succeed([]),
  compact: () => Effect.fail(new Error('compaction is not used')),
  navigateTree: () => Effect.fail(new Error('tree navigation is not used')),
  forkSession: () => Effect.fail(new Error('session fork is not used')),
  getSessionSnapshot: () => Effect.fail(new Error('session snapshot is not used')),
})

export const TestLayer = Layer.mergeAll(
  Layer.succeed(
    ProviderService,
    fromPartial({
      isKnownModel: (model: string) =>
        Effect.sync(() => !harnessState.modelsNotInCatalog.has(model)),
      getProviderForModel: () => Effect.succeed(fromPartial({ models: [] })),
    }),
  ),
  TestSessionProjectionLayer,
  TestSettingsLayer,
  TestSessionLayer,
  TestAgentKernelLayer,
  EmptyExtensionRuntimeLayer,
)

export function resetWaggleRunServiceMocks() {
  lastTreeNodes = []
  harnessState.session = session
  harnessState.modelsNotInCatalog.clear()
  harnessState.providerRestrictions = DEFAULT_SETTINGS.providerRestrictions
  runMock.mockReset()
  persistSnapshotMock.mockReset()
  getTreeMock.mockReset()
  getTreeMock.mockReturnValue(null)
  recordActiveRunMock.mockReset()
  clearActiveRunMock.mockReset()
  clearInterruptedRunsMock.mockReset()
  setTurnCheckpointAnchorMock.mockReset()
}
