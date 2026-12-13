import { WAGGLE_INHERIT_MODEL, type WaggleConfig } from '@shared/types/waggle'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPiWaggle } from '../waggle-run'
import {
  createFakePi,
  createFakeSession,
  fakeRuntimeServices,
  installRuntimeFactories,
  modelFromReference,
  PRIMARY_MODEL,
  payload,
  type RuntimeFactoryInput,
  SECONDARY_MODEL,
  sessionDetail,
  waggleConfig,
} from './run-orchestration.test-utils'

const runMocks = vi.hoisted(() => ({
  createPiProjectModelRuntime: vi.fn(),
  createOpenWaggleAgentSessionFromServices: vi.fn(),
  createSessionListener: vi.fn(),
  createSessionManagerForSession: vi.fn(),
  disposeOpenWagglePiSession: vi.fn(),
  getPiModelAvailableThinkingLevels: vi.fn(),
  resolveSessionWorkingPath: vi.fn(),
}))

vi.mock('../../pi-provider-catalog', () => ({
  createPiProjectModelRuntime: runMocks.createPiProjectModelRuntime,
  getPiModelAvailableThinkingLevels: runMocks.getPiModelAvailableThinkingLevels,
}))

vi.mock('../../pi-session-lifecycle', () => ({
  createOpenWaggleAgentSessionFromServices: runMocks.createOpenWaggleAgentSessionFromServices,
  disposeOpenWagglePiSession: runMocks.disposeOpenWagglePiSession,
}))

vi.mock('../session-listener', () => ({
  createSessionListener: runMocks.createSessionListener,
}))

vi.mock('../session-manager', () => ({
  createSessionManagerForSession: runMocks.createSessionManagerForSession,
  resolveSessionWorkingPath: runMocks.resolveSessionWorkingPath,
  requireSessionProjectPath: runMocks.resolveSessionWorkingPath,
  sessionRootPath: runMocks.resolveSessionWorkingPath,
}))

function mixedConfig() {
  const baseConfig = waggleConfig()
  return {
    ...baseConfig,
    agents: [
      { ...baseConfig.agents[0], model: SECONDARY_MODEL },
      { ...baseConfig.agents[1], model: WAGGLE_INHERIT_MODEL },
    ],
  } satisfies WaggleConfig
}

describe('Pi Waggle runtime model resolution', () => {
  beforeEach(() => {
    runMocks.createPiProjectModelRuntime.mockReset()
    runMocks.createOpenWaggleAgentSessionFromServices.mockReset()
    runMocks.createSessionListener.mockReset()
    runMocks.createSessionManagerForSession.mockReset()
    runMocks.disposeOpenWagglePiSession.mockReset()
    runMocks.getPiModelAvailableThinkingLevels.mockReset()
    runMocks.resolveSessionWorkingPath.mockReset()
    runMocks.resolveSessionWorkingPath.mockReturnValue('/repo')
    runMocks.createSessionManagerForSession.mockReturnValue({
      buildSessionContext: () => ({ messages: [] }),
    })
    runMocks.createSessionListener.mockReturnValue(() => undefined)
    runMocks.getPiModelAvailableThinkingLevels.mockReturnValue(['off', 'medium', 'high'])
  })

  it('uses the selected standard model for inherited agents when the first turn is pinned', async () => {
    const sessionMessages: unknown[] = []
    const fakePi = createFakePi((message) => sessionMessages.push(message))
    const session = createFakeSession(fakePi.getAgentEndHandler, sessionMessages)
    const turnEvents: unknown[] = []
    runMocks.createPiProjectModelRuntime.mockImplementation(async (input: RuntimeFactoryInput) => {
      installRuntimeFactories(input, fakePi.pi)
      return { model: modelFromReference(input.modelReference), services: fakeRuntimeServices() }
    })
    runMocks.createOpenWaggleAgentSessionFromServices.mockResolvedValue({ session })

    await runPiWaggle({
      session: sessionDetail(),
      // The kernel resolves (and births) this before calling the run functions.
      workingPath: '/repo',
      runId: 'run-waggle-pinned-first-inherited-second',
      payload: payload('Compare the design'),
      model: SECONDARY_MODEL,
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      waggle: {
        config: mixedConfig(),
        inheritedModel: PRIMARY_MODEL,
        onWaggleEvent: vi.fn(),
        onTurnEvent: (event) => turnEvents.push(event),
      },
    })

    expect(runMocks.createPiProjectModelRuntime).toHaveBeenCalledWith(
      expect.objectContaining({ modelReference: SECONDARY_MODEL }),
    )
    expect(fakePi.pi.setModel).toHaveBeenCalledWith(modelFromReference(PRIMARY_MODEL))
    expect(turnEvents).toContainEqual(
      expect.objectContaining({ type: 'turn-end', turnNumber: 1, agentModel: PRIMARY_MODEL }),
    )
  })
})
