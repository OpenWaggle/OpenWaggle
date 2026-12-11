import type { PreparedAttachment } from '@shared/types/agent'
import { SessionBranchId, SessionId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, render, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import type { LexicalEditor } from 'lexical'
import { createRef, type RefObject } from 'react'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { useBranchSummaryStore } from '@/features/chat/state'
import { LexicalComposerEditor } from '@/features/composer/components/LexicalComposerEditor'
import { setEditorText } from '@/features/composer/lib'
import { buildComposerDraftContextKey } from '@/features/composer/lib/composer-draft-context'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useScopedComposerDrafts } from '../useScopedComposerDrafts'

/*
 * "Move to project…" changes the project every draft key of the Session names. The composer showed
 * an empty draft under the new key, and what was written stayed under keys no composer builds
 * again; a Session pop-out then gave back both, and the old text and image were lost.
 */
vi.mock('@/features/sessions/hooks', () => ({
  useProject: () => ({ projectPath: null }),
}))

const SESSION = SessionId('moved')
const IMAGE = fromPartial<PreparedAttachment>({ id: 'image-1', kind: 'image', name: 'a.png' })

function workspace(projectPath: string | null) {
  return fromPartial<SessionWorkspace>({
    tree: { session: { id: SESSION, projectPath } },
    activeBranchId: SessionBranchId(`${SESSION}:main`),
    activeNodeId: null,
  })
}

function keyIn(projectPath: string | null, branch = 'main') {
  return buildComposerDraftContextKey({
    projectPath,
    sessionId: SESSION,
    activeBranchId: SessionBranchId(`${SESSION}:${branch}`),
  })
}

function Harness({ editorRef }: { readonly editorRef: RefObject<LexicalEditor | null> }) {
  const ready = useScopedComposerDrafts(SESSION)
  return (
    <LexicalComposerEditor
      editorRef={editorRef}
      disabled={!ready}
      onSubmit={vi.fn()}
      placeholder="Ask"
      checkAndConvertPaste={vi.fn(() => false)}
    />
  )
}

beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useSessionStore.setState(useSessionStore.getInitialState())
  useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
  useQueuedMessageEditStore.setState(useQueuedMessageEditStore.getInitialState())
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: null } })
})

it('keeps showing what was written when the Session moves to a project, and files its drafts there', async () => {
  const editorRef = createRef<LexicalEditor>()
  // Another branch's draft, which the composer does not show.
  useComposerStore.getState().saveScopedDraft(keyIn(null, 'other'), {
    input: 'on the other branch',
    attachments: [],
  })
  useSessionStore.setState({ activeWorkspace: workspace(null) })
  render(<Harness editorRef={editorRef} />)
  await waitFor(() => expect(editorRef.current?.isEditable()).toBe(true))
  const editor = editorRef.current
  if (!editor) throw new Error('Expected an editor.')
  act(() => setEditorText(editor, 'old text'))
  act(() => useComposerStore.getState().addAttachments([IMAGE]))
  await waitFor(() => expect(useComposerStore.getState().input).toBe('old text'))

  await act(async () => useSessionStore.setState({ activeWorkspace: workspace('/repo') }))

  const moved = useComposerStore.getState()
  expect(moved.activeDraftContextKey).toBe(keyIn('/repo'))
  expect(moved.input).toBe('old text')
  expect(moved.attachments).toEqual([IMAGE])
  expect(screen.getByRole('textbox', { name: 'Message input' })).toHaveTextContent('old text')
  expect(Object.keys(moved.scopedDrafts)).toEqual([keyIn('/repo', 'other')])
  expect(moved.scopedDrafts[keyIn('/repo', 'other')]?.input).toBe('on the other branch')

  // What is typed after the move joins it, in one draft.
  act(() => setEditorText(editor, 'old text and new'))
  await waitFor(() => expect(useComposerStore.getState().input).toBe('old text and new'))
  expect(useComposerStore.getState().attachments).toEqual([IMAGE])
})

it('leaves a draft already filed under the new project where it is, and shows that one', async () => {
  useComposerStore
    .getState()
    .saveScopedDraft(keyIn('/repo'), { input: 'filed there', attachments: [] })
  const editorRef = createRef<LexicalEditor>()
  useSessionStore.setState({ activeWorkspace: workspace(null) })
  render(<Harness editorRef={editorRef} />)
  await waitFor(() => expect(editorRef.current?.isEditable()).toBe(true))
  const editor = editorRef.current
  if (!editor) throw new Error('Expected an editor.')
  act(() => setEditorText(editor, 'written here'))
  await waitFor(() => expect(useComposerStore.getState().input).toBe('written here'))

  await act(async () => useSessionStore.setState({ activeWorkspace: workspace('/repo') }))

  expect(useComposerStore.getState().input).toBe('filed there')
  expect(useComposerStore.getState().scopedDrafts[keyIn(null)]?.input).toBe('written here')
})

// The edit named the old key, so the composer left edit mode after the move.
it.each([
  ['the shown draft', 'main'],
  ['a draft on another branch', 'other'],
])('keeps a Follow-up edit open in %s in edit mode', async (_place, branch) => {
  useComposerStore.getState().saveScopedDraft(keyIn(null, 'other'), {
    input: 'edit on the other branch',
    attachments: [],
  })
  useQueuedMessageEditStore.getState().setEdit(SESSION, {
    phase: 'beginning',
    followUpId: 'follow-up-1',
    contextKey: keyIn(null, branch),
  })
  const editorRef = createRef<LexicalEditor>()
  useSessionStore.setState({ activeWorkspace: workspace(null) })
  render(<Harness editorRef={editorRef} />)
  await waitFor(() => expect(editorRef.current?.isEditable()).toBe(true))

  await act(async () => useSessionStore.setState({ activeWorkspace: workspace('/repo') }))

  expect(useQueuedMessageEditStore.getState().edits[SESSION]).toEqual({
    phase: 'beginning',
    followUpId: 'follow-up-1',
    contextKey: keyIn('/repo', branch),
  })
})
