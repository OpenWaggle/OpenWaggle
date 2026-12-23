import type { PreparedAttachment } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useComposerStore } from '../../state/composer-store'
import { useComposerAttachments } from '../useComposerAttachments'

const mocks = vi.hoisted(() => ({
  prepareAttachmentFromText:
    vi.fn<(text: string, operationId: string, name?: string) => Promise<PreparedAttachment>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    prepareAttachmentFromText: mocks.prepareAttachmentFromText,
  }),
}))

const pastedText = 'x'.repeat(12_001)
const pastedAttachment: PreparedAttachment = {
  id: 'pasted-a',
  kind: 'text',
  name: 'pasted.txt',
  path: '/tmp/pasted-a.txt',
  mimeType: 'text/plain',
  sizeBytes: 12_001,
  extractedText: pastedText.slice(0, 12_000),
}

describe('composer long-paste isolation', () => {
  beforeEach(() => {
    mocks.prepareAttachmentFromText.mockReset()
    useComposerStore.setState(useComposerStore.getInitialState())
  })

  it.each(['success', 'failure'])(
    'ignores previous-draft preparation %s after navigation',
    async (outcome) => {
      let finish: () => void = () => undefined
      mocks.prepareAttachmentFromText.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () => {
              if (outcome === 'success') resolve(pastedAttachment)
              else reject(new Error('Attachment preparation failed'))
            }
          }),
      )
      useComposerStore.getState().switchScopedDraftContext('draft-a')
      const hook = renderHook(() => useComposerAttachments({ projectPath: '/project' }))
      act(() => {
        expect(hook.result.current.checkAndConvertPaste(pastedText, 'draft A')).toBe(true)
      })
      act(() => {
        useComposerStore.getState().switchScopedDraftContext('draft-b')
        useComposerStore.getState().setInput('draft B')
      })
      await act(async () => finish())
      expect(useComposerStore.getState().input).toBe('draft B')
      expect(hook.result.current.attachments).toHaveLength(0)
      expect(hook.result.current.hasPreparingTextAttachment).toBe(false)
    },
  )

  it('preserves newer text typed in the same draft when preparation fails', async () => {
    let fail: (error: Error) => void = () => undefined
    mocks.prepareAttachmentFromText.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        }),
    )
    useComposerStore.getState().switchScopedDraftContext('draft-a')
    useComposerStore.getState().setInput('draft A')
    const hook = renderHook(() => useComposerAttachments({ projectPath: '/project' }))
    act(() => {
      expect(hook.result.current.checkAndConvertPaste(pastedText, 'draft A')).toBe(true)
    })
    act(() => useComposerStore.getState().setInput('draft A with more typing'))
    await act(async () => fail(new Error('Attachment preparation failed')))
    expect(useComposerStore.getState().input).toBe('draft A with more typing')
    expect(hook.result.current.attachments).toHaveLength(0)
    expect(hook.result.current.hasPreparingTextAttachment).toBe(false)
  })

  it('does not start long-paste conversion while the draft is disabled', () => {
    mocks.prepareAttachmentFromText.mockResolvedValue(pastedAttachment)
    const hook = renderHook(() =>
      useComposerAttachments({ projectPath: '/project', disabled: true }),
    )
    act(() => {
      expect(hook.result.current.checkAndConvertPaste(pastedText, '')).toBe(false)
    })
    expect(mocks.prepareAttachmentFromText).not.toHaveBeenCalled()
  })

  it('keeps long-paste conversion available to a fresh draft without a Session', async () => {
    mocks.prepareAttachmentFromText.mockResolvedValue(pastedAttachment)
    const hook = renderHook(() => useComposerAttachments({ projectPath: '/project' }))
    await act(async () => {
      expect(hook.result.current.checkAndConvertPaste(pastedText, '')).toBe(true)
    })
    expect(hook.result.current.attachments.map((attachment) => attachment.id)).toEqual(['pasted-a'])
    expect(hook.result.current.hasPreparingTextAttachment).toBe(false)
  })

  it('asks the Host to name a long paste after its chip, so the sent message shows that name', async () => {
    mocks.prepareAttachmentFromText.mockImplementation(async (_text, _operationId, name) => ({
      ...pastedAttachment,
      name: name ?? pastedAttachment.name,
    }))
    const hook = renderHook(() => useComposerAttachments({ projectPath: '/project' }))
    await act(async () => {
      expect(hook.result.current.checkAndConvertPaste(pastedText, '')).toBe(true)
    })
    expect(mocks.prepareAttachmentFromText).toHaveBeenCalledWith(
      pastedText,
      expect.any(String),
      'Pasted Text 1.md',
    )
    expect(hook.result.current.attachments.map((attachment) => attachment.name)).toEqual([
      'Pasted Text 1.md',
    ])
  })
})

// The real provider store, holding a catalog that lists the Session's model: the selector that
// reads the model's attachment limits once returned a new object on every read, and React re-ran
// it until "Maximum update depth exceeded" replaced the composer.
describe('composer attachments with the Session model in the catalog', () => {
  const sessionId = SessionId('session-a')
  const model = SupportedModelId('openai/test-model')

  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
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
            },
          ],
        },
      ],
    })
  })

  afterEach(() => {
    useChatStore.setState(useChatStore.getInitialState())
    useProviderStore.setState(useProviderStore.getInitialState())
  })

  it('renders, and keeps rendering as the draft changes', () => {
    const hook = renderHook(() => useComposerAttachments({ projectPath: '/project' }))
    act(() => useComposerStore.getState().setInput('a prompt'))
    expect(hook.result.current.attachments).toEqual([])
    expect(hook.result.current.attachmentError).toBeNull()
  })
})
