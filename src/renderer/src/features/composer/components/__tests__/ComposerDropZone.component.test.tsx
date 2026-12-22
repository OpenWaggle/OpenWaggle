import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import type { LexicalEditor } from 'lexical'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import type { UseFileAttachmentResult } from '../../hooks/useFileAttachment'
import {
  INTERNAL_QUEUED_MESSAGE_DRAG_MIME,
  setInternalDragActive,
} from '../../lib/queued-message-drag'
import { ChatFileDropArea } from '../ChatFileDropArea'
import { ComposerDropZone } from '../ComposerDropZone'

afterEach(() => {
  setInternalDragActive(false)
})

function fileAttachment(overrides: Partial<UseFileAttachmentResult> = {}) {
  return fromPartial<UseFileAttachmentResult>({
    isDragOver: false,
    isAtCapacity: false,
    handleDragEnter: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDragOver: vi.fn(),
    handleDrop: vi.fn(),
    handleDropFiles: vi.fn(async () => undefined),
    ...overrides,
  })
}

describe('ComposerDropZone', () => {
  it('lifts the composer surface above its dock with restrained token depth', () => {
    const editorRef = createRef<LexicalEditor | null>()
    render(
      <ComposerDropZone editorRef={editorRef} fileAttachment={fileAttachment()}>
        <div contentEditable />
      </ComposerDropZone>,
    )

    expect(screen.getByRole('region', { name: 'Composer file drop zone' })).toHaveClass(
      'z-10',
      'shadow-composer-dock',
    )
  })

  it('focuses the DOM editor from outer chrome before the Lexical ref is registered', () => {
    const editorRef = createRef<LexicalEditor | null>()
    const { container } = render(
      <ComposerDropZone editorRef={editorRef} fileAttachment={fileAttachment()}>
        <div contentEditable />
      </ComposerDropZone>,
    )

    fireEvent.mouseDown(screen.getByRole('region', { name: 'Composer file drop zone' }))

    expect(container.querySelector('[contenteditable="true"]')).toHaveFocus()
  })

  it('preserves focus for interactive controls inside the composer surface', () => {
    const editorRef = createRef<LexicalEditor | null>()
    const { container } = render(
      <ComposerDropZone editorRef={editorRef} fileAttachment={fileAttachment()}>
        <div contentEditable />
        <Button type="button">Composer action</Button>
        <input aria-label="Composer search" />
      </ComposerDropZone>,
    )

    const editor = container.querySelector('[contenteditable="true"]')
    const button = screen.getByRole('button', { name: 'Composer action' })
    const input = screen.getByRole('textbox', { name: 'Composer search' })

    button.focus()
    fireEvent.mouseDown(button)
    expect(button).toHaveFocus()
    expect(editor).not.toHaveFocus()

    input.focus()
    fireEvent.mouseDown(input)
    expect(input).toHaveFocus()
    expect(editor).not.toHaveFocus()
  })
})

describe('ChatFileDropArea whole-chat drop zone', () => {
  it('shows the whole-chat overlay and forwards files dropped over the transcript', () => {
    const editorRef = createRef<LexicalEditor | null>()
    const handleDropFiles = vi.fn(async () => undefined)
    const video = new File(['video'], 'demo.mp4', { type: 'video/mp4' })

    render(
      <ChatFileDropArea>
        <div data-testid="transcript-area">Transcript content</div>
        <ComposerDropZone
          editorRef={editorRef}
          fileAttachment={fileAttachment({ handleDropFiles })}
        >
          <div contentEditable />
        </ComposerDropZone>
      </ChatFileDropArea>,
    )

    const transcript = screen.getByTestId('transcript-area')
    fireEvent.dragEnter(transcript, { dataTransfer: { types: ['Files'], files: [video] } })
    expect(screen.getByText('Drop files to attach')).toBeInTheDocument()

    fireEvent.drop(transcript, { dataTransfer: { types: ['Files'], files: [video] } })
    expect(screen.queryByText('Drop files to attach')).not.toBeInTheDocument()
    expect(handleDropFiles).toHaveBeenCalledWith([video])
  })

  it('ignores internal queued-message drags so the file overlay never appears', () => {
    const editorRef = createRef<LexicalEditor | null>()
    const handleDropFiles = vi.fn(async () => undefined)

    render(
      <ChatFileDropArea>
        <div data-testid="transcript-area">Transcript content</div>
        <ComposerDropZone
          editorRef={editorRef}
          fileAttachment={fileAttachment({ handleDropFiles })}
        >
          <div contentEditable />
        </ComposerDropZone>
      </ChatFileDropArea>,
    )

    const transcript = screen.getByTestId('transcript-area')
    fireEvent.dragEnter(transcript, {
      dataTransfer: { types: [INTERNAL_QUEUED_MESSAGE_DRAG_MIME, 'Files'], files: [] },
    })
    expect(screen.queryByText('Drop files to attach')).not.toBeInTheDocument()

    setInternalDragActive(true)
    fireEvent.dragEnter(transcript, {
      dataTransfer: { types: ['Files'], files: [] },
    })
    expect(screen.queryByText('Drop files to attach')).not.toBeInTheDocument()
    expect(handleDropFiles).not.toHaveBeenCalled()

    // Review finding: window blur / dragend clears internalDragActive so a dropped dragend can
    // never permanently break external file drops.
    window.dispatchEvent(new Event('blur'))
    fireEvent.dragEnter(transcript, {
      dataTransfer: { types: ['Files'], files: [] },
    })
    expect(screen.getByText('Drop files to attach')).toBeInTheDocument()

    setInternalDragActive(true)
    window.dispatchEvent(new Event('dragend'))
    fireEvent.dragEnter(transcript, {
      dataTransfer: { types: ['Files'], files: [] },
    })
    expect(screen.getByText('Drop files to attach')).toBeInTheDocument()
  })
})
