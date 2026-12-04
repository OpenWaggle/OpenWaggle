import { SessionId, SessionNodeId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PINNED_SESSION_REPOSITORY_STUB } from '../../ports/__tests__/session-projection-pin-stub'
import { AgentKernelMissingEntryError, AgentKernelService } from '../../ports/agent-kernel-service'
import {
  NOTHING_KEPT,
  SessionProjectionRepository,
} from '../../ports/session-projection-repository'
import { SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'
import { compactAgentSession, navigateAgentSessionTree } from '../agent-session-service'
import {
  sessionServiceProviderLayer,
  sessionServiceSession,
  sessionServiceSettingsLayer,
} from './agent-session-service.test-utils'
import { EmptyExtensionRuntimeLayer } from './extension-runtime-test-layer'
import { emptySessionCatalogMethods } from './session-repository-test-support'

const persistSnapshotMock = vi.fn()
const compactMock = vi.fn()
const navigateTreeMock = vi.fn()

const session = sessionServiceSession

const TestSessionProjectionLayer = Layer.succeed(SessionProjectionRepository, {
  get: () => Effect.succeed(session),
  getOptional: () => Effect.succeed(session),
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
  setTurnCheckpointAnchor: () => Effect.void,
  ...PINNED_SESSION_REPOSITORY_STUB,
})

const TestSessionLayer = Layer.succeed(SessionRepository, {
  ...emptySessionCatalogMethods,
  list: () => Effect.succeed([]),
  listArchivedBranches: () => Effect.succeed([]),
  getTree: () => Effect.succeed(null),
  listResourceProjectionPage: () =>
    Effect.succeed({ nodes: [], throughCreatedOrder: null, hasMore: false }),
  getResourceProjectionNodes: () => Effect.succeed([]),
  getWorkspace: () => Effect.succeed(null),
  persistSnapshot: (input) =>
    Effect.sync(() => {
      persistSnapshotMock(input)
    }),
  updateRuntime: () => Effect.void,
  renameBranch: () => Effect.void,
  archiveBranch: () => Effect.void,
  restoreBranch: () => Effect.void,
  updateTreeUiState: () => Effect.void,
  recordActiveRun: () => Effect.void,
  clearActiveRun: () => Effect.void,
  clearInterruptedRuns: () => Effect.void,
  listActiveRunsForRecovery: () => Effect.succeed([]),
  markActiveRunInterrupted: () => Effect.void,
})

const TestAgentKernelLayer = Layer.succeed(AgentKernelService, {
  createSession: () => Effect.fail(new Error('createSession is not used')),
  run: () => Effect.fail(new Error('run is not used')),
  getContextUsage: () => Effect.fail(new Error('getContextUsage is not used')),
  listExtensionCommands: () => Effect.succeed([]),
  compact: (input) =>
    Effect.tryPromise({
      try: async () => compactMock(input),
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }),
  navigateTree: (input) =>
    Effect.tryPromise({
      try: async () => navigateTreeMock(input),
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }),
  forkSession: () => Effect.fail(new Error('forkSession is not used')),
  getSessionSnapshot: () => Effect.fail(new Error('getSessionSnapshot is not used')),
})

const TestLayer = Layer.mergeAll(
  TestSessionProjectionLayer,
  sessionServiceProviderLayer,
  sessionServiceSettingsLayer,
  TestSessionLayer,
  TestAgentKernelLayer,
  EmptyExtensionRuntimeLayer,
)

const RestrictedLayer = Layer.mergeAll(
  TestSessionProjectionLayer,
  sessionServiceProviderLayer,
  Layer.succeed(SettingsService, {
    get: () => Effect.succeed({ ...DEFAULT_SETTINGS, providerRestrictions: { openai: false } }),
    update: () => Effect.void,
    initialize: () => Effect.void,
    flushForTests: () => Effect.void,
  }),
  TestSessionLayer,
  TestAgentKernelLayer,
  EmptyExtensionRuntimeLayer,
)

describe('agent session commands', () => {
  beforeEach(() => {
    persistSnapshotMock.mockReset()
    compactMock.mockReset()
    navigateTreeMock.mockReset()
  })

  it('forwards manual compaction lifecycle events while persisting the compacted session snapshot', async () => {
    const events: unknown[] = []
    compactMock.mockImplementation(async (input) => {
      input.onEvent({
        type: 'compaction_start',
        reason: 'manual',
        timestamp: 10,
        model: SupportedModelId('openai/gpt-5.4'),
      })
      input.onEvent({
        type: 'compaction_end',
        reason: 'manual',
        result: {
          summary: 'Kept the active task context.',
          firstKeptEntryId: 'kept-user',
          tokensBefore: 123456,
        },
        aborted: false,
        willRetry: false,
        timestamp: 20,
        model: SupportedModelId('openai/gpt-5.4'),
      })
      return {
        summary: 'Kept the active task context.',
        firstKeptEntryId: 'kept-user',
        tokensBefore: 123456,
        piSessionId: 'pi-session-1',
        piSessionFile: '/tmp/pi-session-1.jsonl',
        sessionSnapshot: {
          activeNodeId: 'compaction-summary',
          nodes: [],
        },
      }
    })

    const result = await Effect.runPromise(
      compactAgentSession({
        sessionId: SessionId('session-1'),
        model: SupportedModelId('openai/gpt-5.4'),
        onEvent: (event) => events.push(event),
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result).toEqual({
      summary: 'Kept the active task context.',
      firstKeptEntryId: 'kept-user',
      tokensBefore: 123456,
    })
    expect(events.map((event) => event)).toMatchObject([
      { type: 'compaction_start', reason: 'manual' },
      { type: 'compaction_end', reason: 'manual', aborted: false },
    ])
    expect(compactMock).toHaveBeenCalledWith(
      expect.objectContaining({ compactionThresholdPercent: 80 }),
    )
    expect(persistSnapshotMock).toHaveBeenCalledWith({
      sessionId: SessionId('session-1'),
      nodes: [],
      activeNodeId: 'compaction-summary',
      piSessionId: 'pi-session-1',
      piSessionFile: '/tmp/pi-session-1.jsonl',
    })
  })

  it('passes the manual compaction cancellation signal to the kernel', async () => {
    const abortController = new AbortController()
    compactMock.mockResolvedValue({
      summary: 'Kept the active task context.',
      firstKeptEntryId: 'kept-user',
      tokensBefore: 123456,
      piSessionId: 'pi-session-1',
      piSessionFile: '/tmp/pi-session-1.jsonl',
      sessionSnapshot: {
        activeNodeId: 'compaction-summary',
        nodes: [],
      },
    })

    await Effect.runPromise(
      compactAgentSession({
        sessionId: SessionId('session-1'),
        model: SupportedModelId('openai/gpt-5.4'),
        signal: abortController.signal,
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(compactMock).toHaveBeenCalledWith(
      expect.objectContaining({ signal: abortController.signal }),
    )
  })

  it('treats stale projected nodes that are missing from the Pi JSONL session as cancelled navigation', async () => {
    navigateTreeMock.mockRejectedValue(new AgentKernelMissingEntryError('stale-node'))

    const result = await Effect.runPromise(
      navigateAgentSessionTree({
        sessionId: SessionId('session-1'),
        model: SupportedModelId('openai/gpt-5.4'),
        targetNodeId: SessionNodeId('stale-node'),
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result).toEqual({ cancelled: true })
    expect(persistSnapshotMock).not.toHaveBeenCalled()
  })

  it('persists the returned Pi session snapshot after successful navigation', async () => {
    navigateTreeMock.mockResolvedValue({
      piSessionId: 'pi-session-1',
      piSessionFile: '/tmp/pi-session-1.jsonl',
      sessionSnapshot: {
        activeNodeId: 'target-node',
        nodes: [],
      },
      editorText: 'draft',
      cancelled: false,
    })

    const result = await Effect.runPromise(
      navigateAgentSessionTree({
        sessionId: SessionId('session-1'),
        model: SupportedModelId('openai/gpt-5.4'),
        targetNodeId: SessionNodeId('target-node'),
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result).toEqual({ editorText: 'draft', cancelled: false })
    expect(persistSnapshotMock).toHaveBeenCalledWith({
      sessionId: SessionId('session-1'),
      nodes: [],
      activeNodeId: 'target-node',
      piSessionId: 'pi-session-1',
      piSessionFile: '/tmp/pi-session-1.jsonl',
    })
  })

  it('refuses manual compaction when the project refuses the Session model provider', async () => {
    await expect(
      Effect.runPromise(
        compactAgentSession({
          sessionId: SessionId('session-1'),
          model: SupportedModelId('openai/gpt-5.4'),
          onEvent: () => undefined,
        }).pipe(Effect.provide(RestrictedLayer)),
      ),
    ).rejects.toThrow('provider "openai"')
    expect(compactMock).not.toHaveBeenCalled()
  })

  it('refuses a summarizing tree navigation, but not a plain one, under a refused provider', async () => {
    navigateTreeMock.mockResolvedValue({
      cancelled: false,
      piSessionId: 'pi-session-1',
      sessionSnapshot: { nodes: [], activeNodeId: 'target' },
    })
    const navigate = (summarize: boolean) =>
      Effect.runPromise(
        navigateAgentSessionTree({
          sessionId: SessionId('session-1'),
          model: SupportedModelId('openai/gpt-5.4'),
          targetNodeId: SessionNodeId('target'),
          summarize,
        }).pipe(Effect.provide(RestrictedLayer)),
      )

    await expect(navigate(true)).rejects.toThrow('provider "openai"')
    expect(navigateTreeMock).not.toHaveBeenCalled()
    await navigate(false)
    expect(navigateTreeMock).toHaveBeenCalledTimes(1)
  })
})
