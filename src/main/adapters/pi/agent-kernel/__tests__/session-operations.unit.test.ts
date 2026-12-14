import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Message } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentKernelMissingEntryError } from '../../../../ports/agent-kernel-service'
import {
  compactPiSession,
  forkPiSession,
  getPiContextUsage,
  getPiExtensionCommands,
  getPiSessionSnapshot,
  navigatePiSessionTree,
} from '../session-operations'

interface FakeSession {
  readonly sessionId: string
  readonly sessionFile: string
  readonly abortCompaction: () => void
  readonly compact: (instructions?: string) => Promise<{
    readonly summary: string
    readonly firstKeptEntryId: string
    readonly tokensBefore: number
  }>
  readonly getContextUsage: () =>
    | { readonly tokens: number; readonly contextWindow: number; readonly percent: number }
    | undefined
  readonly navigateTree: (
    targetNodeId: string,
    options: { readonly summarize: boolean; readonly customInstructions?: string },
  ) => Promise<{ readonly editorText?: string; readonly cancelled: boolean }>
  readonly subscribe: (listener: unknown) => () => void
  readonly sessionManager: { readonly getEntries: () => unknown[] }
}

type SessionOperation = (session: FakeSession) => unknown

const operationMocks = vi.hoisted(() => ({
  createPiSessionRuntime: vi.fn(),
  createSessionListener: vi.fn(),
  disposeOpenWagglePiSession: vi.fn(),
  projectPiSessionSnapshot: vi.fn(),
  withOpenWagglePiSessionLifecycleContext: vi.fn(),
  withPiSession: vi.fn(),
  withReadOnlyPiSession: vi.fn(),
  readOnlySessionFile: vi.fn<() => string | undefined>(() => undefined),
  existingSessionFile: vi.fn<() => string | undefined>(() => '/repo/session.jsonl'),
  unsearchableFolder: vi.fn<() => string | undefined>(() => undefined),
  folderMissing: vi.fn(() => false),
}))

vi.mock('../pi-session-search', () => ({
  unsearchablePiSessionFolder: operationMocks.unsearchableFolder,
}))

vi.mock('../session-runtime', () => ({
  createPiSessionRuntime: operationMocks.createPiSessionRuntime,
  withPiSession: operationMocks.withPiSession,
  withReadOnlyPiSession: operationMocks.withReadOnlyPiSession,
}))

vi.mock('../../pi-session-lifecycle', () => ({
  disposeOpenWagglePiSession: operationMocks.disposeOpenWagglePiSession,
  withOpenWagglePiSessionLifecycleContext: operationMocks.withOpenWagglePiSessionLifecycleContext,
}))

vi.mock('../session-listener', () => ({
  createSessionListener: operationMocks.createSessionListener,
}))

vi.mock('../session-manager', () => ({
  createReadOnlySessionManagerForSession: async () => ({
    getSessionId: () => 'pi-session-1',
    getSessionFile: operationMocks.readOnlySessionFile,
    isPersisted: () => false,
  }),
  resolveSessionWorkingPath: () => '/repo',
  sessionWorkingFolderMissing: operationMocks.folderMissing,
  findExistingPiSessionFile: operationMocks.existingSessionFile,
}))

vi.mock('../session-projection', () => ({
  projectPiSessionSnapshot: operationMocks.projectPiSessionSnapshot,
}))

const SESSION_ID = SessionId('session-operations')
const MODEL = SupportedModelId('openai/gpt-5.5')

function input() {
  return {
    session: {
      id: SESSION_ID,
      title: 'Session operations',
      projectPath: '/repo',
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      messages: [],
      createdAt: 1,
      updatedAt: 2,
    },
    model: MODEL,
  }
}

/** A Session whose projection holds a transcript. */
function withTranscript() {
  return {
    ...input(),
    session: { ...input().session, messages: [fromPartial<Message>({ id: 'm1', role: 'user' })] },
  }
}

function createSession(overrides: Partial<FakeSession> = {}) {
  return {
    sessionId: 'pi-session-1',
    sessionFile: '/repo/session.jsonl',
    abortCompaction: vi.fn(),
    compact: vi.fn(async () => ({
      summary: 'Compacted context',
      firstKeptEntryId: 'node-2',
      tokensBefore: 100,
    })),
    getContextUsage: vi.fn(() => ({ tokens: 40, contextWindow: 100, percent: 40 })),
    navigateTree: vi.fn(async () => ({ editorText: 'selected prompt', cancelled: false })),
    subscribe: vi.fn(() => vi.fn()),
    sessionManager: { getEntries: () => [] },
    ...overrides,
  } satisfies FakeSession
}

describe('Pi session operations', () => {
  let session: FakeSession

  beforeEach(() => {
    session = createSession()
    operationMocks.createPiSessionRuntime.mockReset()
    operationMocks.createSessionListener.mockReset()
    operationMocks.disposeOpenWagglePiSession.mockReset()
    operationMocks.projectPiSessionSnapshot.mockReset()
    operationMocks.withOpenWagglePiSessionLifecycleContext.mockReset()
    operationMocks.withPiSession.mockReset()
    operationMocks.withReadOnlyPiSession.mockReset()
    operationMocks.folderMissing.mockReturnValue(false)
    operationMocks.projectPiSessionSnapshot.mockReturnValue({ activeNodeId: 'node-2', nodes: [] })
    operationMocks.withPiSession.mockImplementation(
      async (_input: unknown, operation: SessionOperation) => operation(session),
    )
    operationMocks.withReadOnlyPiSession.mockImplementation(
      async (_input: unknown, operation: SessionOperation) => operation(session),
    )
    operationMocks.withOpenWagglePiSessionLifecycleContext.mockImplementation(
      async (_session: unknown, operation: () => Promise<unknown>) => operation(),
    )
  })

  it('maps Pi context usage and snapshots into OpenWaggle session results', async () => {
    await expect(getPiContextUsage(input())).resolves.toEqual({
      tokens: 40,
      contextWindow: 100,
      percent: 40,
    })
    // A snapshot projects the file's entries without an agent session, which would add a
    // thinking level change the file does not hold.
    await expect(getPiSessionSnapshot(input())).resolves.toEqual({
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      sessionSnapshot: { activeNodeId: 'node-2', nodes: [] },
    })
    expect(operationMocks.withReadOnlyPiSession).toHaveBeenCalledTimes(1)
  })

  // QA rounds 20 and 21: a worktree removed outside OpenWaggle made these reads logged refusals.
  it('answers unknown context usage and no commands, opening nothing, when the folder is gone', async () => {
    operationMocks.folderMissing.mockReturnValue(true)
    await expect(getPiContextUsage(input())).resolves.toBeNull()
    await expect(getPiExtensionCommands(input())).resolves.toEqual([])
    expect(operationMocks.withReadOnlyPiSession).not.toHaveBeenCalled()
  })

  it('takes no snapshot of a Session with a transcript whose Pi file cannot be found', async () => {
    // At Host start, an empty snapshot would replace the transcript the Session shows.
    const transcript = withTranscript()

    await expect(getPiSessionSnapshot(transcript)).rejects.toThrow(
      /^This Session's Pi session file /,
    )
    expect(operationMocks.projectPiSessionSnapshot).not.toHaveBeenCalled()
  })

  it("adds the Session's cost per answering model to its context usage", async () => {
    session = createSession({
      sessionManager: {
        getEntries: () => [
          {
            type: 'message',
            message: {
              role: 'assistant',
              provider: 'openai',
              model: 'gpt-6-luna',
              usage: { input: 30, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0.2 } },
            },
          },
        ],
      },
    })

    await expect(getPiContextUsage(input())).resolves.toEqual({
      tokens: 40,
      contextWindow: 100,
      percent: 40,
      session: {
        tokens: 40,
        cost: 0.2,
        models: [{ model: 'openai/gpt-6-luna', tokens: 40, cost: 0.2 }],
      },
    })
  })

  it('compacts with lifecycle events, abort wiring, and cleanup', async () => {
    const controller = new AbortController()
    controller.abort()
    const onEvent = vi.fn()

    const result = await compactPiSession({
      ...withTranscript(),
      customInstructions: 'keep recent decisions',
      signal: controller.signal,
      onEvent,
    })

    expect(session.subscribe).toHaveBeenCalledOnce()
    expect(operationMocks.createSessionListener).toHaveBeenCalledWith(
      expect.objectContaining({
        model: MODEL,
        getContextWindow: expect.any(Function),
        onEvent,
      }),
      expect.any(String),
    )
    expect(session.abortCompaction).toHaveBeenCalledOnce()
    expect(session.compact).toHaveBeenCalledWith('keep recent decisions')
    expect(result).toEqual({
      summary: 'Compacted context',
      firstKeptEntryId: 'node-2',
      tokensBefore: 100,
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      sessionSnapshot: { activeNodeId: 'node-2', nodes: [] },
    })
  })

  it('navigates Pi session trees and maps missing entries to the port error', async () => {
    await expect(
      navigatePiSessionTree({
        ...input(),
        targetNodeId: 'node-2',
        summarize: true,
        customInstructions: 'summarize test context',
      }),
    ).resolves.toEqual({
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      sessionSnapshot: { activeNodeId: 'node-2', nodes: [] },
      editorText: 'selected prompt',
      cancelled: false,
    })
    expect(session.navigateTree).toHaveBeenCalledWith('node-2', {
      summarize: true,
      customInstructions: 'summarize test context',
    })

    session = createSession({
      navigateTree: vi.fn(async () => {
        throw new Error('Entry stale-node not found')
      }),
    })
    await expect(
      navigatePiSessionTree({ ...input(), targetNodeId: 'stale-node' }),
    ).rejects.toBeInstanceOf(AgentKernelMissingEntryError)
  })

  describe("on a created Session whose Pi file was deleted and a folder that may hold a copy can't be read", () => {
    const deletedFile = path.join(tmpdir(), `ow-deleted-${process.pid}-${Date.now()}.jsonl`)
    const COPIES =
      /^This Session's Pi session file is unavailable \(.+\): it was deleted, and a folder that may hold a copy of it \(\/pi\/locked\) cannot be read\. Make it readable/

    beforeEach(() => {
      operationMocks.existingSessionFile.mockReturnValue(undefined)
      operationMocks.unsearchableFolder.mockReturnValue('/pi/locked')
    })
    afterEach(() => {
      operationMocks.existingSessionFile.mockReturnValue('/repo/session.jsonl')
      operationMocks.unsearchableFolder.mockReturnValue(undefined)
    })

    function deleted() {
      const transcript = withTranscript()
      return { ...transcript, session: { ...transcript.session, piSessionFile: deletedFile } }
    }

    it.each<[string, () => Promise<unknown>]>([
      ['forking', () => forkPiSession({ ...deleted(), targetNodeId: 'm1', position: 'before' })],
      ['compacting', () => compactPiSession(deleted())],
      ['navigating', () => navigatePiSessionTree({ ...deleted(), targetNodeId: 'm1' })],
      ['taking a snapshot of', () => getPiSessionSnapshot(deleted())],
    ])('refuses %s, naming the folder, not offering a new transcript', async (_action, run) => {
      await expect(run()).rejects.toThrow(COPIES)
    })
  })

  it('disposes the fork runtime and reports a missing entry when the target is invalid', async () => {
    // The successful fork path, which re-keys the new Pi file, is covered with a real Pi
    // session file in fork-entry-identity.unit.test.ts.
    operationMocks.readOnlySessionFile.mockReturnValueOnce('/repo/source.jsonl')
    const runtimeSession = { sessionId: 'pi-session-2', sessionFile: '/repo/fork.jsonl' }
    const invalidFork = vi.fn(async () => {
      throw new Error('Invalid entry ID for forking')
    })
    operationMocks.createPiSessionRuntime.mockResolvedValue({
      session: runtimeSession,
      fork: invalidFork,
    })
    await expect(
      forkPiSession({ ...input(), targetNodeId: 'missing', position: 'before' }),
    ).rejects.toBeInstanceOf(AgentKernelMissingEntryError)
    expect(operationMocks.disposeOpenWagglePiSession).toHaveBeenCalledWith(runtimeSession)
  })
})
