import type { PreparedAttachment } from '@shared/types/agent'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AutoTextAttachmentChips } from '../AutoTextAttachmentChips'

const NOTES: PreparedAttachment = {
  id: 'attachment-notes',
  kind: 'text',
  origin: 'user-file',
  name: 'notes.txt',
  path: '/project/notes.txt',
  mimeType: 'text/plain',
  sizeBytes: 12,
  extractedText: 'twelve bytes',
}

/*
 * QA round 2: the chips' remove buttons had only a `title`. jsdom, like a browser, falls back
 * to it for the name, but QA's accessibility tree read none, so each also states its `aria-label`.
 */
describe('AutoTextAttachmentChips remove buttons', () => {
  it('names the file a file chip removes', () => {
    const onRemoveAttachment = vi.fn()
    render(
      <AutoTextAttachmentChips
        pendingTextAttachmentChips={[]}
        attachments={[NOTES]}
        onRemoveAttachment={onRemoveAttachment}
        onRemovePendingAttachment={vi.fn()}
      />,
    )

    const remove = screen.getByRole('button', { name: 'Remove notes.txt' })
    expect(remove).toHaveAttribute('aria-label', 'Remove notes.txt')
    expect(remove).toHaveAttribute('title', 'Remove notes.txt')
    fireEvent.click(remove)
    expect(onRemoveAttachment).toHaveBeenCalledWith('attachment-notes')
  })

  it('names the paste a pending text chip removes', () => {
    const onRemovePendingAttachment = vi.fn()
    render(
      <AutoTextAttachmentChips
        pendingTextAttachmentChips={[
          {
            operationId: 'paste-1',
            name: 'Pasted text 1',
            status: 'ready',
            progressPercent: 100,
            attachmentId: 'attachment-paste',
          },
        ]}
        attachments={[]}
        onRemoveAttachment={vi.fn()}
        onRemovePendingAttachment={onRemovePendingAttachment}
      />,
    )

    const remove = screen.getByRole('button', { name: 'Remove Pasted text 1' })
    expect(remove).toHaveAttribute('aria-label', 'Remove Pasted text 1')
    expect(remove).toHaveAttribute('title', 'Remove Pasted text 1')
    fireEvent.click(remove)
    expect(onRemovePendingAttachment).toHaveBeenCalledWith('paste-1', 'attachment-paste')
  })

  it('renders a video icon for video attachments stored as kind file', () => {
    const { container } = render(
      <AutoTextAttachmentChips
        pendingTextAttachmentChips={[]}
        attachments={[
          {
            id: 'attachment-video',
            kind: 'file',
            origin: 'user-file',
            name: 'recording.mp4',
            path: '/project/recording.mp4',
            mimeType: 'video/mp4',
            sizeBytes: 2 * 1024 * 1024,
            extractedText: '',
          },
        ]}
        onRemoveAttachment={vi.fn()}
        onRemovePendingAttachment={vi.fn()}
      />,
    )

    expect(screen.getByText('recording.mp4')).toBeInTheDocument()
    expect(screen.getByText('MP4 · 2.0 MB')).toBeInTheDocument()
    expect(container.querySelector('.lucide-video')).toBeInTheDocument()
  })
})
