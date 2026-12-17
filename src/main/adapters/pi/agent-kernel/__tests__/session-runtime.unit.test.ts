import { SessionId, SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPiSession, createPiSessionRuntime, withPiSession } from '../session-runtime'
import { overrideFileSystemInEachTest } from '../../../../test-support/platform-file-system'

interface RuntimeFactoryOptions {
  readonly cwd: string
  readonly sessionManager: unknown
  readonly sessionStartEvent?: unknown
}

interface RuntimeOptions {
  readonly cwd: string
  readonly agentDir: string
  readonly sessionManager: unknown
}

const runtimeMocks = vi.hoisted(() => ({
  createAgentSessionRuntime: vi.fn(),
  createOpenWaggleAgentSessionFromServices: vi.fn(),
  createPiProjectModelRuntime: vi.fn(),
  createSessionManagerForSession: vi.fn(),
  disposeOpenWagglePiSession: vi.fn(),
  getPiAgentDir: vi.fn(),
  mkdir: vi.fn((_path: string, _options?: unknown) => undefined),
  resolveSessionWorkingPath: vi.fn(),
  sessionManagerCreate: vi.fn(),
}))

vi.mock('@earendil-works/pi-coding-agent', () => ({
  createAgentSessionRuntime: runtimeMocks.createAgentSessionRuntime,
  SessionManager: { create: runtimeMocks.sessionManagerCreate },
}))

// The folders it makes, as the code asks the platform FileSystem.
overrideFileSystemInEachTest({
  makeDirectory: (path, options) => Effect.sync(() => runtimeMocks.mkdir(path, options)),
})

vi.mock('../../pi-session-directory', () => ({
  resolvePiSessionDirectory: (cwd: string) => `${cwd}/.pi-sessions`,
}))
vi.mock('../../pi-provider-catalog', () => ({
  createPiProjectModelRuntime: runtimeMocks.createPiProjectModelRuntime,
  getPiAgentDir: runtimeMocks.getPiAgentDir,
}))

vi.mock('../../pi-session-lifecycle', () => ({
  createOpenWaggleAgentSessionFromServices: runtimeMocks.createOpenWaggleAgentSessionFromServices,
  disposeOpenWagglePiSession: runtimeMocks.disposeOpenWagglePiSession,
}))

vi.mock('../session-manager', () => ({
  createSessionManagerForSession: runtimeMocks.createSessionManagerForSession,
  resolveSessionWorkingPath: runtimeMocks.resolveSessionWorkingPath,
  requireSessionProjectPath: runtimeMocks.resolveSessionWorkingPath,
  sessionRootPath: runtimeMocks.resolveSessionWorkingPath,
}))

const SESSION_ID = SessionId('session-runtime')
const MODEL = SupportedModelId('openai/gpt-5.5')
const session = { sessionId: 'pi-session-1', sessionFile: '/repo/session.jsonl' }
const model = { id: 'gpt-5.5', provider: 'openai', input: ['text'] }
const services = {
  diagnostics: { records: [] },
  resourceLoader: {
    getExtensions: () => ({ errors: [] }),
  },
}
const sessionManager = { id: 'manager-1' }

function input() {
  return {
    session: {
      id: SESSION_ID,
      title: 'Runtime session',
      projectPath: '/repo',
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      messages: [],
      createdAt: 1,
      updatedAt: 2,
    },
    model: MODEL,
    skillToggles: { audit: true },
  }
}

describe('Pi session runtime', () => {
  beforeEach(() => {
    runtimeMocks.createAgentSessionRuntime.mockReset()
    runtimeMocks.createOpenWaggleAgentSessionFromServices.mockReset()
    runtimeMocks.createPiProjectModelRuntime.mockReset()
    runtimeMocks.createSessionManagerForSession.mockReset()
    runtimeMocks.disposeOpenWagglePiSession.mockReset()
    runtimeMocks.getPiAgentDir.mockReset()
    runtimeMocks.resolveSessionWorkingPath.mockReset()
    runtimeMocks.sessionManagerCreate.mockReset()
    runtimeMocks.resolveSessionWorkingPath.mockReturnValue('/repo')
    runtimeMocks.createSessionManagerForSession.mockReturnValue(sessionManager)
    runtimeMocks.createPiProjectModelRuntime.mockResolvedValue({ model, services })
    runtimeMocks.createOpenWaggleAgentSessionFromServices.mockResolvedValue({ session })
    runtimeMocks.getPiAgentDir.mockReturnValue('/agent-dir')
  })

  it('creates a project-scoped Pi session and disposes it after the operation', async () => {
    const operation = vi.fn(async (operationSession) => ({ id: operationSession.sessionId }))

    const result = await withPiSession(input(), operation)

    expect(result).toEqual({ id: 'pi-session-1' })
    expect(runtimeMocks.createPiProjectModelRuntime).toHaveBeenCalledWith({
      projectPath: '/repo',
      modelReference: MODEL,
      compactionThresholdPercent: 80,
      skillToggles: { audit: true },
    })
    expect(runtimeMocks.createOpenWaggleAgentSessionFromServices).toHaveBeenCalledWith({
      services,
      model,
      sessionManager,
    })
    expect(operation).toHaveBeenCalledWith(session)
    expect(runtimeMocks.disposeOpenWagglePiSession).toHaveBeenCalledWith(session)
  })

  it('builds a reusable Pi runtime factory with the OpenWaggle agent directory', async () => {
    runtimeMocks.createAgentSessionRuntime.mockImplementation(
      async (
        createRuntime: (options: RuntimeFactoryOptions) => Promise<unknown>,
        options: RuntimeOptions,
      ) => ({ runtime: await createRuntime({ cwd: options.cwd, sessionManager }), options }),
    )

    const result = await createPiSessionRuntime(input())

    expect(result).toEqual({
      runtime: { session, services, diagnostics: services.diagnostics },
      options: { cwd: '/repo', agentDir: '/agent-dir', sessionManager },
    })
    expect(runtimeMocks.createOpenWaggleAgentSessionFromServices).toHaveBeenCalledWith({
      services,
      model,
      sessionManager,
      sessionStartEvent: undefined,
    })
  })

  it('creates a new Pi session id and session file through the Pi session manager', async () => {
    runtimeMocks.sessionManagerCreate.mockReturnValue({
      getSessionId: () => 'new-pi-session',
      getSessionFile: () => '/repo/new-pi-session.jsonl',
    })

    await expect(createPiSession('/repo')).resolves.toEqual({
      piSessionId: 'new-pi-session',
      piSessionFile: '/repo/new-pi-session.jsonl',
    })
    // In the directory `pi` keeps this folder's sessions in, so `pi --resume` finds it.
    expect(runtimeMocks.sessionManagerCreate).toHaveBeenCalledWith('/repo', '/repo/.pi-sessions')
    // Pi creates the folder only with the first file; a missing one would read as out of reach.
    expect(runtimeMocks.mkdir).toHaveBeenCalledWith('/repo', { recursive: true })
  })
})
