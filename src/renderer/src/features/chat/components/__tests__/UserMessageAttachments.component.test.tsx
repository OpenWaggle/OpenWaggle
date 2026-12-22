import type { UIMessage } from '@shared/types/chat-ui'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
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
})
