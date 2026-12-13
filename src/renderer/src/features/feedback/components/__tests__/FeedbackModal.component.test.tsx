import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'

// Mock IPC
const mockCheckGhCli = vi.fn()
const mockCollectDiagnostics = vi.fn()
const mockSubmitFeedback = vi.fn()
const mockGenerateFeedbackMarkdown = vi.fn()
const mockCopyToClipboard = vi.fn()
const mockOpenExternal = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    checkGhCli: (...args: unknown[]) => mockCheckGhCli(...args),
    collectDiagnostics: (...args: unknown[]) => mockCollectDiagnostics(...args),
    submitFeedback: (...args: unknown[]) => mockSubmitFeedback(...args),
    generateFeedbackMarkdown: (...args: unknown[]) => mockGenerateFeedbackMarkdown(...args),
    copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...args),
    openExternal: (...args: unknown[]) => mockOpenExternal(...args),
  },
}))

vi.mock('@/features/settings/state/preferences-store', () => ({
  usePreferencesStore: (selector: (state: { settings: { selectedModel: string } }) => unknown) =>
    selector({ settings: { selectedModel: 'claude-sonnet-4-20250514' } }),
}))

import { FeedbackModal } from '../FeedbackModal'

describe('FeedbackModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCheckGhCli.mockResolvedValue({ available: true, authenticated: true })
    mockCollectDiagnostics.mockResolvedValue({
      os: 'macOS 24.3.0',
      appVersion: '0.1.0',
      electronVersion: '33.0.0',
      nodeVersion: '24.0.0',
      arch: 'arm64',
    })
    mockSubmitFeedback.mockResolvedValue({
      success: true,
      issueUrl: 'https://github.com/openwaggle/openwaggle/issues/1',
    })
    mockGenerateFeedbackMarkdown.mockResolvedValue('## Description\n\nTest')
    mockOpenExternal.mockResolvedValue(undefined)

    // Open the feedback modal
    act(() => {
      useUIStore.getState().openFeedbackModal()
    })
  })

  it('renders the modal with title and form fields', () => {
    render(<FeedbackModal />)

    expect(screen.getByText('Report Issue')).toBeDefined()
    expect(screen.getByPlaceholderText('Brief summary of the issue')).toBeDefined()
    expect(screen.getByPlaceholderText(/What were you doing/)).toBeDefined()
  })

  it('renders category buttons', () => {
    render(<FeedbackModal />)

    expect(screen.getByText('Bug')).toBeDefined()
    expect(screen.getByText('Feature')).toBeDefined()
    expect(screen.getByText('Question')).toBeDefined()
  })

  it('renders attachment toggle checkboxes', () => {
    render(<FeedbackModal />)

    expect(screen.getByText('System info (OS, versions)')).toBeDefined()
    expect(screen.getByText('Recent app and Session Host logs')).toBeDefined()
    expect(screen.getByText('Last error context')).toBeDefined()
    expect(screen.getByText('Last user message')).toBeDefined()
    expect(screen.getByText('Model & provider info')).toBeDefined()
  })

  it('renders footer buttons', () => {
    render(<FeedbackModal />)

    expect(screen.getByText('Cancel')).toBeDefined()
    expect(screen.getByText('Copy & Open GitHub')).toBeDefined()
    expect(screen.getByText('Submit Issue')).toBeDefined()
  })

  it('disables Submit Issue when title is empty', () => {
    render(<FeedbackModal />)

    const submitBtn = screen.getByText('Submit Issue')
    expect(submitBtn.closest('button')?.disabled).toBe(true)
  })

  it('closes modal on escape key', () => {
    render(<FeedbackModal />)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(useUIStore.getState().feedbackModalOpen).toBe(false)
  })

  it('closes modal on cancel button', () => {
    // Re-open
    act(() => {
      useUIStore.getState().openFeedbackModal()
    })

    render(<FeedbackModal />)
    fireEvent.click(screen.getByText('Cancel'))
    expect(useUIStore.getState().feedbackModalOpen).toBe(false)
  })

  it('pre-fills from error context', () => {
    act(() => {
      useUIStore.getState().openFeedbackModal({
        code: 'rate-limited',
        message: 'Too many requests to provider',
        userMessage: 'Rate limited by provider',
        suggestion: 'Wait a moment and try again.',
        retryable: true,
      })
    })

    render(<FeedbackModal />)

    const titleInput = screen.getByPlaceholderText('Brief summary of the issue')
    expect(titleInput).toBeInstanceOf(HTMLInputElement)
    if (!(titleInput instanceof HTMLInputElement)) {
      throw new Error('Expected feedback title input')
    }
    expect(titleInput.value).toBe('Rate limited by provider')
    // The raw error goes in the report's Error Context section, so the description is left for
    // what only the person knows (#442 and #504 arrived with the raw error as their description).
    const description = screen.getByPlaceholderText(/What were you doing/)
    expect(description).toBeInstanceOf(HTMLTextAreaElement)
    if (!(description instanceof HTMLTextAreaElement)) {
      throw new Error('Expected feedback description textarea')
    }
    expect(description.value).toBe('')
  })

  it('shows the exact report before it is sent, and follows the included sections', async () => {
    mockGenerateFeedbackMarkdown.mockImplementation((payload: { includeLogs: boolean }) =>
      Promise.resolve(payload.includeLogs ? '## Recent Logs\n\nline' : '## Description'),
    )
    render(<FeedbackModal />)

    fireEvent.click(screen.getByText('Preview report'))
    expect(await screen.findByText(/## Recent Logs/)).toBeDefined()

    fireEvent.click(screen.getByText('Recent app and Session Host logs'))
    expect(await screen.findByText('## Description')).toBeDefined()
    expect(screen.queryByText(/## Recent Logs/)).toBeNull()
  })
})
