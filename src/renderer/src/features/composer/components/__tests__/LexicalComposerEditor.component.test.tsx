import { SupportedModelId, WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { LexicalEditor } from 'lexical'
import { act, createRef, type RefObject } from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  insertSkillReferenceAtActiveSlash,
  insertWagglePresetAtActiveSlash,
  setEditorText,
} from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { LexicalComposerEditor } from '../LexicalComposerEditor'
import { FileMentionNode } from '../nodes/FileMentionNode'
import { SkillMentionNode } from '../nodes/SkillMentionNode'
import { SymbolMentionNode } from '../nodes/SymbolMentionNode'
import { WaggleMentionNode } from '../nodes/WaggleMentionNode'

vi.mock('@/features/sessions/hooks', () => ({
  useProject: () => ({ projectPath: null }),
}))

function requireEditor(editorRef: RefObject<LexicalEditor | null>) {
  if (!editorRef.current) throw new Error('Expected Lexical editor')
  return editorRef.current
}

function reviewPreset() {
  return {
    id: WagglePresetId('review'),
    name: 'Review',
    description: 'Review the implementation',
    config: {
      mode: 'sequential',
      agents: [
        {
          label: 'Architect',
          model: SupportedModelId('openai/gpt-5.5'),
          roleDescription: 'Reviews architecture',
          color: 'blue',
        },
        {
          label: 'Reviewer',
          model: SupportedModelId('anthropic/claude-sonnet-4'),
          roleDescription: 'Challenges findings',
          color: 'amber',
        },
      ],
      stop: { primary: 'consensus', maxTurnsSafety: 4 },
    },
    isBuiltIn: false,
    createdAt: 1,
    updatedAt: 1,
  } satisfies WagglePreset
}

describe('LexicalComposerEditor', () => {
  beforeAll(() => {
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
  })

  it("submits the preserved prompt with Pi's serialized skill command", async () => {
    const editorRef = createRef<LexicalEditor>()
    const onSubmit = vi.fn()
    render(
      <LexicalComposerEditor
        onSubmit={onSubmit}
        placeholder="Ask"
        editorRef={editorRef}
        checkAndConvertPaste={vi.fn(() => false)}
      />,
    )
    await waitFor(() => expect(editorRef.current).not.toBeNull())

    act(() => setEditorText(requireEditor(editorRef), 'Keep the existing prompt /cav'))
    await waitFor(() =>
      expect(useComposerStore.getState().input).toBe('Keep the existing prompt /cav'),
    )
    act(() => insertSkillReferenceAtActiveSlash('caveman', 'Caveman'))
    await waitFor(() =>
      expect(useComposerStore.getState().input).toBe('Keep the existing prompt /skill:caveman '),
    )

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message input' }), {
      key: 'Enter',
    })

    expect(onSubmit).toHaveBeenCalledWith('Keep the existing prompt /skill:caveman ')
  })

  it('updates Lexical editability when disabled changes after mount', async () => {
    const editorRef = createRef<LexicalEditor>()
    const props = {
      onSubmit: vi.fn(),
      placeholder: 'Ask',
      editorRef,
      checkAndConvertPaste: vi.fn(() => false),
    }
    const { rerender } = render(<LexicalComposerEditor {...props} />)
    await waitFor(() => expect(editorRef.current?.isEditable()).toBe(true))

    rerender(<LexicalComposerEditor {...props} disabled />)

    await waitFor(() => expect(editorRef.current?.isEditable()).toBe(false))
    // Lexical 0.53 drops the textbox role from a read-only editor with no accessible name; the
    // label keeps the disabled composer a named, read-only textbox.
    const input = screen.getByRole('textbox', { name: 'Message input' })
    expect(input).toHaveAttribute('aria-readonly', 'true')
    expect(input).toHaveAttribute('aria-disabled', 'true')
  })

  // The editor is built from an extension since Lexical 0.53 deprecated LexicalComposer. An
  // extension rethrows editor errors by default, which would take the renderer down.
  it('builds the editor from the composer config and logs editor errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const editorRef = createRef<LexicalEditor>()
    render(
      <LexicalComposerEditor
        onSubmit={vi.fn()}
        placeholder="Ask"
        editorRef={editorRef}
        checkAndConvertPaste={vi.fn(() => false)}
      />,
    )
    await waitFor(() => expect(editorRef.current).not.toBeNull())
    const editor = requireEditor(editorRef)

    expect(editor._config.namespace).toBe('composer')
    expect(
      editor.hasNodes([FileMentionNode, SkillMentionNode, SymbolMentionNode, WaggleMentionNode]),
    ).toBe(true)
    const input = screen.getByRole('textbox', { name: 'Message input' })
    expect(input).toHaveClass('composer-lexical-root')
    expect(input.querySelector('p')).toHaveClass('composer-lexical-paragraph')

    expect(() =>
      act(() =>
        editor.update(
          () => {
            throw new Error('broken update')
          },
          { discrete: true },
        ),
      ),
    ).not.toThrow()
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('Lexical editor error'))
    consoleError.mockRestore()
  })

  it('preserves the prompt and renders a one-shot Waggle preset as a chip', async () => {
    const editorRef = createRef<LexicalEditor>()
    const onSubmit = vi.fn()
    render(
      <LexicalComposerEditor
        onSubmit={onSubmit}
        placeholder="Ask"
        editorRef={editorRef}
        checkAndConvertPaste={vi.fn(() => false)}
      />,
    )
    await waitFor(() => expect(editorRef.current).not.toBeNull())

    act(() => setEditorText(requireEditor(editorRef), 'Keep this prompt /rev'))
    await waitFor(() => expect(useComposerStore.getState().input).toBe('Keep this prompt /rev'))
    act(() => insertWagglePresetAtActiveSlash(reviewPreset()))

    await waitFor(() => {
      expect(screen.getByText('Review')).toBeInTheDocument()
      expect(useComposerStore.getState().input).toBe('Keep this prompt ')
      expect(useComposerStore.getState().selectedWagglePreset?.id).toBe(WagglePresetId('review'))
    })

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message input' }), { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledWith('Keep this prompt ')
  })
})
