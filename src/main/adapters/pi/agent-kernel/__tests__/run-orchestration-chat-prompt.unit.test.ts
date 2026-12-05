import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPiSession } from '../classic-run'
import {
  createFakePi,
  createFakeSession,
  fakeRuntimeServices,
  installRuntimeFactories,
  modelFromReference,
  PRIMARY_MODEL,
  payload,
  type RuntimeFactoryInput,
  sessionDetail,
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

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'

/** The `chat` prompt option the runtime of a classic Run of `session` is built with. */
async function chatOptionOfRun(
  session: Omit<ReturnType<typeof sessionDetail>, 'projectPath'> & {
    readonly projectPath: string | null
    readonly chatFolderPath?: string
  },
) {
  const fakePi = createFakePi()
  const piSession = createFakeSession(fakePi.getAgentEndHandler)
  runMocks.createPiProjectModelRuntime.mockImplementation(async (input: RuntimeFactoryInput) => {
    installRuntimeFactories(input, fakePi.pi)
    return { model: modelFromReference(input.modelReference), services: fakeRuntimeServices() }
  })
  runMocks.createOpenWaggleAgentSessionFromServices.mockResolvedValue({ session: piSession })

  await runPiSession({
    session,
    workingPath: session.projectPath ?? CHAT_FOLDER,
    model: PRIMARY_MODEL,
    signal: new AbortController().signal,
    onEvent: vi.fn(),
    chatInstructions: 'Answer in Portuguese.',
    runId: 'run-classic',
    payload: payload('Split the rent'),
  })
  const input: unknown = runMocks.createPiProjectModelRuntime.mock.calls[0]?.[0]
  return typeof input === 'object' && input !== null && 'chat' in input ? input.chat : undefined
}

describe('the opening of a Run', () => {
  beforeEach(() => {
    runMocks.createPiProjectModelRuntime.mockReset()
    runMocks.createOpenWaggleAgentSessionFromServices.mockReset()
    runMocks.createSessionListener.mockReset().mockReturnValue(() => undefined)
    runMocks.createSessionManagerForSession.mockReset().mockReturnValue({
      buildSessionContext: () => ({ messages: [] }),
    })
    runMocks.disposeOpenWagglePiSession.mockReset()
    runMocks.getPiModelAvailableThinkingLevels.mockReset().mockReturnValue(['off', 'medium'])
    runMocks.resolveSessionWorkingPath.mockReset().mockReturnValue(CHAT_FOLDER)
  })

  // A Waggle Run needs a project, so a Chat never has one.
  it("is a Chat's, with the Chat instructions, in a Chat", async () => {
    const chat = await chatOptionOfRun({
      ...sessionDetail(),
      projectPath: null,
      chatFolderPath: CHAT_FOLDER,
    })

    expect(chat).toEqual({ folderPath: CHAT_FOLDER, instructions: 'Answer in Portuguese.' })
  })

  it("stays Pi's in a project Session", async () => {
    await expect(chatOptionOfRun(sessionDetail())).resolves.toBeUndefined()
  })
})
