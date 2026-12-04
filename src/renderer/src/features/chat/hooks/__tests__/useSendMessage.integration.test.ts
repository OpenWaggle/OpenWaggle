import { fromPartial } from '@total-typescript/shoehorn'
import type { AgentSendPayload } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { WaggleConfig } from '@shared/types/waggle'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearInlineVisualizationStatesForTests,
  reportInlineVisualizationState,
} from '../../state/inline-visualization-state'
import { createSendHandlers } from '../useSendMessage'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    sendMessage: vi.fn(),
    sendWaggleMessage: vi.fn(),
  },
}))

type SendDeps = Parameters<typeof createSendHandlers>[0]

function makeDeps(overrides: Partial<SendDeps> = {}) {
  return {
    activeSessionId: null,
    projectPath: '/test/project',
    createSession: vi.fn<SendDeps['createSession']>().mockResolvedValue(SessionId('new-session')),
    defaultThinkingLevel: 'medium',
    sendMessage: vi.fn<(p: AgentSendPayload) => Promise<void>>().mockResolvedValue(undefined),
    sendMessageToSession: vi.fn<SendDeps['sendMessageToSession']>().mockResolvedValue(undefined),
    sendWaggleMessage: vi
      .fn<(payload: AgentSendPayload) => Promise<void>>()
      .mockResolvedValue(undefined),
    startWaggleCollaboration: vi.fn<SendDeps['startWaggleCollaboration']>(),
    ...overrides,
  } satisfies SendDeps
}

describe('createSendHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(clearInlineVisualizationStatesForTests)

  describe('handleSend', () => {
    it('with active session: calls sendMessage directly', async () => {
      const convId = SessionId('session-5')
      const deps = makeDeps({ activeSessionId: convId })
      const { handleSend } = createSendHandlers(deps)
      const payload: AgentSendPayload = { text: 'hello', attachments: [] }

      await handleSend(payload)

      expect(deps.sendMessage).toHaveBeenCalledWith(payload)
    })

    it('without active session: creates a session and sends the first message to that exact session', async () => {
      const deps = makeDeps({ activeSessionId: null })
      const { handleSend } = createSendHandlers(deps)
      const payload: AgentSendPayload = { text: 'hello', attachments: [] }

      await handleSend(payload)

      expect(deps.createSession).toHaveBeenCalledWith('/test/project', undefined, 'medium')
      expect(deps.sendMessageToSession).toHaveBeenCalledWith('new-session', payload, null)
      expect(deps.sendMessage).not.toHaveBeenCalled()
    })

    it('with no project: creates a Chat named from the message and sends it there', async () => {
      const createChat = vi.fn<NonNullable<SendDeps['createChat']>>()
      createChat.mockResolvedValue(SessionId('new-chat'))
      const deps = makeDeps({ activeSessionId: null, projectPath: null, createChat })
      const payload: AgentSendPayload = { text: 'Split the rent', attachments: [] }

      await createSendHandlers(deps).handleSend(payload)

      expect(createChat).toHaveBeenCalledWith('Split the rent', 'medium')
      expect(deps.sendMessageToSession).toHaveBeenCalledWith('new-chat', payload, null)
      expect(deps.createSession).not.toHaveBeenCalled()
    })

    it('rejects first-message sends when no project is selected', async () => {
      const deps = makeDeps({
        activeSessionId: null,
        projectPath: null,
      })
      const { handleSend } = createSendHandlers(deps)
      const payload: AgentSendPayload = { text: 'hello', attachments: [] }

      await expect(handleSend(payload)).rejects.toThrow('Select a project before sending.')

      expect(deps.createSession).not.toHaveBeenCalled()
      expect(deps.sendMessage).not.toHaveBeenCalled()
    })
  })

  describe('handleSendText', () => {
    it('wraps handleSend with correct payload shape', async () => {
      const convId = SessionId('session-6')
      const deps = makeDeps({ activeSessionId: convId })
      const { handleSendText } = createSendHandlers(deps)

      await handleSendText('test message')

      expect(deps.sendMessage).toHaveBeenCalledWith({
        text: 'test message',
        attachments: [],
      })
    })

    it('attaches mounted visualization context to non-composer text sends', async () => {
      const sessionId = SessionId('session-visualization-feedback')
      reportInlineVisualizationState({
        instanceId: 'service-map-instance',
        sessionId,
        sourcePath: '/repo/service-map.html',
        title: 'Service map',
        state: { selectedService: 'api' },
      })
      const deps = makeDeps({ activeSessionId: sessionId })

      await createSendHandlers(deps).handleSendText('Retry with this selection')

      expect(deps.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          text: 'Retry with this selection',
          visualizationContext: {
            title: 'Service map',
            sourcePath: '/repo/service-map.html',
            state: { selectedService: 'api' },
          },
        }),
      )
    })
  })

  describe('handleSendWaggle', () => {
    it('sends first-message Waggle payloads to the created session instead of the next active session', async () => {
      const deps = makeDeps({ activeSessionId: null })
      const { handleSendWaggle } = createSendHandlers(deps)
      const payload: AgentSendPayload = { text: 'waggle', attachments: [] }
      const config: WaggleConfig = {
        mode: 'sequential',
        agents: [
          {
            label: 'Planner',
            model: SupportedModelId('openai/gpt-5.5'),
            roleDescription: 'Plan the work',
            color: 'blue',
          },
          {
            label: 'Reviewer',
            model: SupportedModelId('anthropic/claude-sonnet-4-5'),
            roleDescription: 'Review the work',
            color: 'amber',
          },
        ],
        stop: { primary: 'consensus', maxTurnsSafety: 2 },
      }

      await handleSendWaggle(payload, config)

      expect(deps.createSession).toHaveBeenCalledWith('/test/project', undefined, 'medium')
      expect(deps.sendMessageToSession).toHaveBeenCalledWith('new-session', payload, config)
      expect(deps.startWaggleCollaboration).toHaveBeenCalledWith('new-session', config)
      expect(deps.sendWaggleMessage).not.toHaveBeenCalled()
    })

    it('refuses Waggle in a new Chat before creating one, since Waggle needs a project', async () => {
      const createChat = vi.fn<NonNullable<SendDeps['createChat']>>()
      const deps = makeDeps({ activeSessionId: null, projectPath: null, createChat })
      const payload: AgentSendPayload = { text: 'waggle', attachments: [] }
      const config = fromPartial<WaggleConfig>({ mode: 'sequential' })

      await expect(createSendHandlers(deps).handleSendWaggle(payload, config)).rejects.toThrow(
        'Waggle needs a project. Choose one to start Waggle.',
      )
      expect(createChat).not.toHaveBeenCalled()
    })
  })
})
