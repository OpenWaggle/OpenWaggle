import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import type { ReviewCommentLocation } from '../state/review-store'

const logger = createRendererLogger('diff-inline-threads')

export interface ThreadActionResult {
  readonly ok: boolean
  readonly error?: string
}

export interface InlineChangeRequestThreadsState {
  readonly threads: readonly ChangeRequestReviewThread[]
  readonly draftComments: readonly ChangeRequestReviewDraftComment[]
  readonly headCommit: string | null
  readonly canReply: boolean
  readonly canResolve: boolean
  readonly canAddDraft: boolean
  readonly replyToThread: (threadId: string, body: string) => Promise<ThreadActionResult>
  readonly toggleResolveThread: (threadId: string, resolved: boolean) => Promise<ThreadActionResult>
  readonly addDraftComment: (
    location: ReviewCommentLocation,
    body: string,
  ) => Promise<ThreadActionResult>
  readonly deleteDraftComment: (commentId: string) => Promise<ThreadActionResult>
  readonly refresh: () => void
}

interface LoadedUrlState {
  readonly url: string | null
  readonly threads: readonly ChangeRequestReviewThread[]
  readonly draftComments: readonly ChangeRequestReviewDraftComment[]
  readonly headCommit: string | null
}

const EMPTY_LOADED: LoadedUrlState = {
  url: null,
  threads: [],
  draftComments: [],
  headCommit: null,
}

function appendOptimisticReply(
  threads: readonly ChangeRequestReviewThread[],
  threadId: string,
  body: string,
) {
  const optimistic: ChangeRequestComment = {
    id: `local-reply:${crypto.randomUUID()}`,
    kind: 'review-comment',
    author: { login: 'you' },
    body,
    createdAt: new Date().toISOString(),
    editedAt: null,
    url: null,
  }
  return threads.map((thread) =>
    thread.id === threadId ? { ...thread, comments: [...thread.comments, optimistic] } : thread,
  )
}

function updateThreadResolved(
  threads: readonly ChangeRequestReviewThread[],
  threadId: string,
  resolved: boolean,
) {
  return threads.map((thread) => (thread.id === threadId ? { ...thread, resolved } : thread))
}

/**
 * Loads existing remote PR/MR review threads and Host-persisted review drafts for a Change request
 * URL so they render inline inside the Changes diff panel as well as Pull requests -> Code.
 *
 * Supports sending multiple sequential replies to the same existing thread without locking out the
 * reply box after the first reply.
 */
export function useInlineChangeRequestThreads(input: {
  readonly url: string | null
  readonly headCommit?: string | null
  readonly refreshToken?: number
  /** Set false when the caller (e.g. ChangeRequestCodeTab) already loads review drafts separately. */
  readonly loadDrafts?: boolean
}) {
  const { url, headCommit: providedHeadCommit = null, refreshToken = 0, loadDrafts = true } = input
  const [loaded, setLoaded] = useState<LoadedUrlState>(EMPTY_LOADED)
  const [reloadCounter, setReloadCounter] = useState(0)
  const requestIdRef = useRef(0)

  const current = url !== null && loaded.url === url ? loaded : EMPTY_LOADED
  const effectiveHeadCommit = providedHeadCommit ?? current.headCommit

  const refresh = useCallback(() => {
    setReloadCounter((count) => count + 1)
  }, [])

  useEffect(() => {
    if (url === null || !('readChangeRequest' in api)) return
    requestIdRef.current += 1
    const currentId = requestIdRef.current
    let cancelled = false

    const patchLoaded = (update: (prev: LoadedUrlState) => LoadedUrlState) => {
      setLoaded((prev) => update(prev.url === url ? prev : { ...EMPTY_LOADED, url }))
    }

    void api
      .readChangeRequest({ url }, 'conversation')
      .then((read) => {
        if (cancelled || currentId !== requestIdRef.current) return
        if (read.section === 'conversation' && read.outcome.ok) {
          const nextThreads = read.outcome.value.reviewThreads
          patchLoaded((prev) => ({ ...prev, threads: nextThreads }))
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) logger.warn('Failed to load inline PR/MR threads', { error: String(error) })
      })

    if (providedHeadCommit === null) {
      void api
        .readChangeRequest({ url }, 'detail')
        .then((read) => {
          if (cancelled || currentId !== requestIdRef.current) return
          if (read.section === 'detail' && read.outcome.ok) {
            const nextHead = read.outcome.value.detail.headCommit
            patchLoaded((prev) => ({ ...prev, headCommit: nextHead }))
          }
        })
        .catch(() => undefined)
    }

    if (loadDrafts && 'changeRequestReviewDraft' in api) {
      void api
        .changeRequestReviewDraft({ url }, { op: 'read', headCommit: providedHeadCommit })
        .then((result) => {
          if (cancelled || currentId !== requestIdRef.current) return
          if (result.status === 'saved') {
            patchLoaded((prev) => ({ ...prev, draftComments: result.draft?.comments ?? [] }))
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            logger.warn('Failed to load PR/MR draft comments', { error: String(error) })
          }
        })
    }

    return () => {
      cancelled = true
    }
  }, [url, providedHeadCommit, refreshToken, reloadCounter, loadDrafts])

  const replyToThread = useCallback(
    async (threadId: string, body: string) => {
      if (url === null || !('writeChangeRequest' in api)) {
        return { ok: false, error: 'Cannot reply right now.' } satisfies ThreadActionResult
      }
      const trimmed = body.trim()
      if (trimmed.length === 0) {
        return { ok: false, error: 'Reply cannot be empty.' } satisfies ThreadActionResult
      }
      try {
        const result = await api.writeChangeRequest(
          { url },
          { action: 'reply', threadId, body: trimmed },
        )
        if (result.status !== 'done') {
          return {
            ok: false,
            error: result.status === 'cancelled' ? 'Cancelled.' : result.message,
          } satisfies ThreadActionResult
        }
        setLoaded((prev) =>
          prev.url === url
            ? { ...prev, threads: appendOptimisticReply(prev.threads, threadId, trimmed) }
            : prev,
        )
        setReloadCounter((count) => count + 1)
        return { ok: true } satisfies ThreadActionResult
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to post reply.',
        } satisfies ThreadActionResult
      }
    },
    [url],
  )

  const toggleResolveThread = useCallback(
    async (threadId: string, resolved: boolean) => {
      if (url === null || !('writeChangeRequest' in api)) {
        return {
          ok: false,
          error: 'Cannot update thread state right now.',
        } satisfies ThreadActionResult
      }
      try {
        const result = await api.writeChangeRequest(
          { url },
          { action: 'resolve-thread', threadId, resolved },
        )
        if (result.status !== 'done') {
          return {
            ok: false,
            error: result.status === 'cancelled' ? 'Cancelled.' : result.message,
          } satisfies ThreadActionResult
        }
        setLoaded((prev) =>
          prev.url === url
            ? { ...prev, threads: updateThreadResolved(prev.threads, threadId, resolved) }
            : prev,
        )
        return { ok: true } satisfies ThreadActionResult
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to update thread.',
        } satisfies ThreadActionResult
      }
    },
    [url],
  )

  const addDraftComment = useCallback(
    async (location: ReviewCommentLocation, body: string) => {
      if (url === null || effectiveHeadCommit === null || !('changeRequestReviewDraft' in api)) {
        return {
          ok: false,
          error: 'Cannot save draft comment without an active PR/MR head commit.',
        } satisfies ThreadActionResult
      }
      const trimmed = body.trim()
      if (trimmed.length === 0) {
        return { ok: false, error: 'Comment cannot be empty.' } satisfies ThreadActionResult
      }
      const endLine = location.endLine ?? location.line
      const side = location.lineType === 'remove' ? ('left' as const) : ('right' as const)
      try {
        const result = await api.changeRequestReviewDraft(
          { url },
          {
            op: 'save-comment',
            headCommit: effectiveHeadCommit,
            comment: {
              path: location.filePath,
              line: endLine,
              side,
              ...(location.endLine !== undefined && location.endLine !== location.line
                ? { startLine: location.line }
                : {}),
              body: trimmed,
              headCommit: effectiveHeadCommit,
            },
          },
        )
        if (result.status !== 'saved') {
          return { ok: false, error: result.message } satisfies ThreadActionResult
        }
        setLoaded((prev) =>
          prev.url === url ? { ...prev, draftComments: result.draft?.comments ?? [] } : prev,
        )
        return { ok: true } satisfies ThreadActionResult
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Could not save draft comment.',
        } satisfies ThreadActionResult
      }
    },
    [url, effectiveHeadCommit],
  )

  const deleteDraftComment = useCallback(
    async (commentId: string) => {
      if (url === null || !('changeRequestReviewDraft' in api)) {
        return { ok: false, error: 'Cannot delete draft comment.' } satisfies ThreadActionResult
      }
      try {
        const result = await api.changeRequestReviewDraft(
          { url },
          { op: 'delete-comment', id: commentId, headCommit: effectiveHeadCommit },
        )
        if (result.status !== 'saved') {
          return { ok: false, error: result.message } satisfies ThreadActionResult
        }
        setLoaded((prev) =>
          prev.url === url ? { ...prev, draftComments: result.draft?.comments ?? [] } : prev,
        )
        return { ok: true } satisfies ThreadActionResult
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Could not delete draft comment.',
        } satisfies ThreadActionResult
      }
    },
    [url, effectiveHeadCommit],
  )

  const state: InlineChangeRequestThreadsState = {
    threads: current.threads,
    draftComments: current.draftComments,
    headCommit: effectiveHeadCommit,
    canReply: url !== null && 'writeChangeRequest' in api,
    canResolve: url !== null && 'writeChangeRequest' in api,
    canAddDraft: url !== null && effectiveHeadCommit !== null && 'changeRequestReviewDraft' in api,
    replyToThread,
    toggleResolveThread,
    addDraftComment,
    deleteDraftComment,
    refresh,
  }
  return state
}
