import type { PreparedAttachment } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { renderHook } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import type { LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useComposerStore } from '../../state/composer-store'
import { useComposerSubmission } from '../useComposerSubmission'

const sessionId = SessionId('session-a')
const model = SupportedModelId('openai/test-model')

// The real provider store, holding a catalog that lists the Session's model: the selector that
// read the model's attachment limits once returned a new object on every read, and React re-ran
// it until "Maximum update depth exceeded" replaced the composer.
describe('useComposerSubmission with the Session model in the catalog', () => {
  beforeEach(() => {
    useChatStore.setState({
      activeSessionId: sessionId,
      activeSession: fromPartial<SessionDetail>({ id: sessionId, executionModel: model }),
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [
        {
          provider: 'openai',
          displayName: 'OpenAI',
          auth: {
            configured: true,
            source: 'api-key',
            apiKeyConfigured: true,
            apiKeySource: 'api-key',
            oauthConnected: false,
            supportsApiKey: true,
            supportsOAuth: false,
          },
          models: [
            {
              id: model,
              modelId: 'test-model',
              name: 'Test Model',
              provider: 'openai',
              available: true,
              availableThinkingLevels: [],
              input: ['text'],
            },
          ],
        },
      ],
    })
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerStore.setState({
      activeDraftContextKey: `session:${sessionId}`,
      attachments: [
        fromPartial<PreparedAttachment>({ id: 'image-a', kind: 'image', name: 'shot.png' }),
      ],
      input: 'look at this',
    })
  })

  afterEach(() => {
    useChatStore.setState(useChatStore.getInitialState())
    useProviderStore.setState(useProviderStore.getInitialState())
  })

  it("blocks an image the model's catalog entry does not accept, and keeps the draft", () => {
    const onSend = vi.fn()
    const onToast = vi.fn()
    const editorRef: RefObject<LexicalEditor | null> = { current: null }
    const { result } = renderHook(() =>
      useComposerSubmission({
        openParallelWaggleGroup: undefined,
        onSend,
        onEnqueue: vi.fn(async () => undefined),
        onToast,
        isLoading: false,
        requiresText: false,
        clearOnSubmit: true,
        recordHistory: true,
        allowEnqueue: true,
        editorRef,
        projectPath: '/project',
        attachments: useComposerStore.getState().attachments,
        hasPreparingTextAttachment: false,
      }),
    )

    expect(result.current.handleSubmit()).toBe(false)

    expect(onSend).not.toHaveBeenCalled()
    expect(onToast).toHaveBeenCalledWith('Test Model does not support image attachments.')
    expect(useComposerStore.getState().input).toBe('look at this')
  })
})
