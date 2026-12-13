import type { PreparedAttachment } from '@shared/types/agent'
import { SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { act, renderHook } from '@testing-library/react'
import { useScopedComposerDrafts } from '@/features/composer/hooks'
import { markAttachmentsSubmitted, useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import {
  adoptAttachmentPreview,
  attachmentPreviewImage,
  releaseAttachmentPreviewUrls,
} from '@/shared/lib/attachment-preview-urls'
import { popOutWithDrafts } from '../lib/session-drafts'
import { ipc } from './draft-handover-ipc.test-harness'

/*
 * A Session's draft moves into its pop-out and back (`docs/specs/session-pop-out.md`, "Popping out,
 * returning and closing"). One jsdom page plays each window in turn: the stores are reset between
 * them, as a new page starts with its own. The real composer draft hook mounts the Session's
 * composer in each. A test file mocks the preload with `draft-handover-ipc.test-harness`.
 */
export const SESSION = SessionId('popped-out')
export const OTHER = SessionId('other')
export const IMAGE_BYTES = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
export const IMAGE: PreparedAttachment = {
  id: 'image-1',
  kind: 'image',
  name: 'shot.png',
  path: '/tmp/shot.png',
  mimeType: 'image/png',
  sizeBytes: IMAGE_BYTES.length,
  extractedText: '',
}
export const RESOURCE: PreparedAttachment = {
  id: 'resource-1',
  kind: 'text',
  origin: 'session-resource',
  name: 'notes.md',
  path: '/sessions/notes.md',
  mimeType: 'text/markdown',
  sizeBytes: 12,
  extractedText: 'Session notes',
}

export function workspace(projectPath: string) {
  const value: SessionWorkspace = {
    tree: {
      session: {
        id: SESSION,
        title: 'Popped out',
        projectPath,
        createdAt: 1,
        updatedAt: 1,
        lastActiveNodeId: SessionNodeId('node-1'),
        lastActiveBranchId: null,
      },
      nodes: [],
      branches: [],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: SessionNodeId('node-1'),
    transcriptPath: [],
  }
  return value
}

export const composer = () => useComposerStore.getState()
export const keyIn = (projectPath: string) =>
  `project:${projectPath}:session:${SESSION}:node:node-1`

/**
 * A window starts: empty stores, then its composer mounts on the Session in `projectPath`. The
 * previous window's page is gone, not cleared, so nothing of it discards anything.
 */
export function startWindow(projectPath: string) {
  const previous = composer()
  markAttachmentsSubmitted([
    ...previous.attachments,
    ...Object.values(previous.scopedDrafts).flatMap((draft) => draft.attachments),
  ])
  useComposerStore.setState(useComposerStore.getInitialState(), true)
  useSessionStore.setState({ activeWorkspace: workspace(projectPath), draftBranch: null })
}

export function mountComposer() {
  return renderHook(() => useScopedComposerDrafts(SESSION))
}

/** The bytes behind an attachment's preview in this window, or `null`. */
export async function previewBytes(attachmentId: string) {
  const image = attachmentPreviewImage(attachmentId)
  return image === null ? null : new Uint8Array(await image.arrayBuffer())
}

/** The main window, with a draft, an image and a Session resource on the Session, pops it out. */
export async function popOutFromMainWindow() {
  startWindow('/repo')
  const shown = mountComposer()
  adoptAttachmentPreview(IMAGE.id, IMAGE_BYTES, IMAGE.mimeType)
  act(() => {
    composer().setInput('hello')
    composer().replaceAttachments([IMAGE, RESOURCE])
  })
  composer().saveScopedDraft(`project:/repo:session:${SESSION}:branch:b2`, {
    input: 'on another branch',
    attachments: [],
  })
  composer().saveScopedDraft(`project:/repo:session:${OTHER}:main`, {
    input: 'another Session',
    attachments: [],
  })
  let given: SessionDraftHandover | undefined
  await act(() =>
    popOutWithDrafts(SESSION, async (drafts) => {
      given = drafts
      return null
    }),
  )
  // The main window leaves the Session for the home screen.
  shown.unmount()
  if (given === undefined) throw new Error('No drafts were given')
  return given
}

/** Each test starts with no drafts, previews or listeners. */
export function resetDraftHandover() {
  ipc.discardPreparedAttachment.mockClear()
  ipc.syncSessionPopOutDrafts.mockClear()
  ipc.readSessionPopOutDrafts.mockReset().mockResolvedValue(null)
  ipc.takeReturnedSessionDrafts.mockReset().mockResolvedValue([])
  ipc.requested.listener = null
  ipc.returned.listener = null
  ipc.listSessionsByIds.mockReset().mockResolvedValue([])
  releaseAttachmentPreviewUrls([IMAGE, RESOURCE])
  useSessionStore.setState({ sessions: [] })
}
