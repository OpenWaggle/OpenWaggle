import type { UIMessage } from '@shared/types/chat-ui'
import { ATTACHMENT_TRUNCATED_MARKER } from '@shared/utils/attachment-text'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const mockCopyToClipboard = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...args),
  },
}))

import { UserMessageAttachmentChips } from '../UserMessageAttachments'

afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps a chip for each copy of a file attached twice, each with a key of its own', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const parts: Extract<UIMessage['parts'][number], { type: 'text' }>[] = [
    { type: 'text', content: '[Attachment] report.pdf' },
    { type: 'text', content: '[Attachment] notes.md' },
    { type: 'text', content: '[Attachment] report.pdf' },
  ]

  render(<UserMessageAttachmentChips messageId="u1" parts={parts} />)

  expect(screen.getAllByText('report.pdf')).toHaveLength(2)
  expect(screen.getByText('notes.md')).toBeInTheDocument()
  // React reports two children with the same key, and may drop one of them as the list changes.
  expect(error.mock.calls.flat().join(' ')).not.toContain('same key')
})

it('renders a video icon for video file attachment chips', () => {
  const parts: Extract<UIMessage['parts'][number], { type: 'text' }>[] = [
    { type: 'text', content: '[Attachment] screen-recording.mp4' },
  ]

  const { container } = render(<UserMessageAttachmentChips messageId="u2" parts={parts} />)

  expect(screen.getByText('screen-recording.mp4')).toBeInTheDocument()
  expect(container.querySelector('.lucide-video')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Preview screen-recording.mp4' })).toBeNull()
})

it('opens a single-header ModalDialog with Tree + Source switch when clicking a JSON attachment chip', async () => {
  const jsonText = JSON.stringify({
    instructions: 'Fix rate limit countdown',
    context: [['discussion', JSON.stringify({ number: 767 })]],
  })
  const parts: Extract<UIMessage['parts'][number], { type: 'text' }>[] = [
    {
      type: 'text',
      content: '[Attachment] source-issue-767.json',
      attachment: {
        name: 'source-issue-767.json',
        mimeType: 'application/json',
        sizeBytes: jsonText.length,
        extractedText: jsonText,
      },
    },
  ]

  render(<UserMessageAttachmentChips messageId="u3" parts={parts} />)

  fireEvent.click(screen.getByRole('button', { name: 'Preview source-issue-767.json' }))

  expect(await screen.findByRole('heading', { name: 'source-issue-767.json' })).toBeInTheDocument()
  // Single-surface modal: no nested UserMessageJsonCard header or duplicate Copy button.
  expect(document.querySelector('[data-structured-json-card]')).toBeNull()
  expect(screen.getAllByRole('button', { name: /Copy/i })).toHaveLength(1)

  const treeRadio = screen.getByRole('radio', { name: 'Tree' })
  const sourceRadio = screen.getByRole('radio', { name: 'Source' })
  expect(treeRadio).toHaveAttribute('aria-checked', 'true')
  expect(sourceRadio).toHaveAttribute('aria-checked', 'false')

  fireEvent.click(sourceRadio)
  expect(sourceRadio).toHaveAttribute('aria-checked', 'true')

  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
  expect(screen.queryByRole('heading', { name: 'source-issue-767.json' })).toBeNull()
})

it('shows a truncation strip, hides the trailing sentinel in preview, and keeps Copy truthful for truncated JSON', async () => {
  const truncatedJson = `{"instructions":"cut off mid-stream"${ATTACHMENT_TRUNCATED_MARKER}`
  const parts: Extract<UIMessage['parts'][number], { type: 'text' }>[] = [
    {
      type: 'text',
      content: '[Attachment] huge.json',
      attachment: {
        name: 'huge.json',
        mimeType: 'application/json',
        sizeBytes: 40_000,
        extractedText: truncatedJson,
      },
    },
  ]

  render(<UserMessageAttachmentChips messageId="u4" parts={parts} />)
  fireEvent.click(screen.getByRole('button', { name: 'Preview huge.json' }))

  expect(await screen.findByRole('status')).toHaveTextContent(/12,000 characters/i)
  expect(screen.queryByRole('radio', { name: 'Tree' })).toBeNull()
  expect(screen.getByText(/cut off mid-stream/)).toBeInTheDocument()
  expect(screen.queryByText(/\.\.\.\[truncated\]/)).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Copy huge.json' }))
  expect(mockCopyToClipboard).toHaveBeenCalledWith(truncatedJson)
})

it('renders markdown preview without raw truncation sentinel, renders code with line numbers, and keeps binary chips non-clickable', async () => {
  const truncatedMarkdown = `# Issue Brief\n\nFix **Try again now**${ATTACHMENT_TRUNCATED_MARKER}`
  const parts: Extract<UIMessage['parts'][number], { type: 'text' }>[] = [
    {
      type: 'text',
      content: '[Attachment] brief.md',
      attachment: {
        name: 'brief.md',
        mimeType: 'text/markdown',
        sizeBytes: 18_432,
        origin: 'auto-paste-text',
        extractedText: truncatedMarkdown,
      },
    },
    {
      type: 'text',
      content: '[Attachment] helper.ts',
      attachment: {
        name: 'helper.ts',
        mimeType: 'text/typescript',
        sizeBytes: 58,
        extractedText: 'export const alpha = 1\nexport const beta = 2',
      },
    },
    {
      type: 'text',
      content: '[Attachment] archive.zip',
      attachment: {
        name: 'archive.zip',
        mimeType: 'application/zip',
        sizeBytes: 1200,
      },
    },
  ]

  render(<UserMessageAttachmentChips messageId="u5" parts={parts} />)

  expect(screen.queryByRole('button', { name: 'Preview archive.zip' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Preview brief.md' }))
  expect(await screen.findByText('Issue Brief')).toBeInTheDocument()
  expect(screen.getByText('Try again now').tagName).toBe('STRONG')
  expect(screen.getByRole('status')).toHaveTextContent(/12,000 characters/i)
  expect(screen.queryByText(/\.\.\.\[truncated\]/)).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Copy brief.md' }))
  expect(mockCopyToClipboard).toHaveBeenCalledWith(truncatedMarkdown)
  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))

  fireEvent.click(screen.getByRole('button', { name: 'Preview helper.ts' }))
  expect(await screen.findByRole('heading', { name: 'helper.ts' })).toBeInTheDocument()
  expect(screen.getByText(/export const alpha = 1/)).toBeInTheDocument()
  expect(screen.getByText('2')).toBeInTheDocument()
})
