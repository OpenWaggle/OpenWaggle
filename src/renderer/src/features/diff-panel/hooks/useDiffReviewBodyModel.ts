import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import type { GitFileDiff } from '@shared/types/git'
import { useMemo, useState } from 'react'
import { isReportableSendFailure, sendFailureText } from '@/features/chat/lib'
import type { DiffCodeViewRemoteReview, DiffLineScrollTarget } from '../components/DiffCodeView'
import type { InlineChangeRequestThreadsState } from './useInlineChangeRequestThreads'
import { hashPatch } from '../lib/code-view-items'
import { AUTO_COLLAPSE_FILE_THRESHOLD, filterDiffFiles } from '../lib/diff-filters'
import {
  formatThreadForAgent,
  threadCountsByPath,
  unresolvedThreads,
} from '../lib/inline-thread-helpers'
import type { ReviewCommentWithSnippet } from '../lib/review-comment-payload'
import type { ReviewCommentLocation } from '../state/review-store'
import {
  localViewedStatus,
  useLocalViewedFilesStore,
  viewedEntryKey,
} from '../state/viewed-files-store'

const EMPTY_THREADS: readonly ChangeRequestReviewThread[] = []
const EMPTY_DRAFTS: InlineChangeRequestThreadsState['draftComments'] = []

export interface DiffReviewBodyViewControls {
  readonly hideWhitespace: boolean
  readonly hideTests: boolean
  readonly singleFileMode: boolean
  readonly collapseGeneration: { readonly collapsed: boolean; readonly id: number } | null
}

function useScopedValue<T>(scopeKey: string, initial: T) {
  const [entry, setEntry] = useState<{ readonly key: string; readonly value: T }>({
    key: scopeKey,
    value: initial,
  })
  const value = entry.key === scopeKey ? entry.value : initial
  const update = (change: (prev: T) => T) =>
    setEntry((current) => ({
      key: scopeKey,
      value: change(current.key === scopeKey ? current.value : initial),
    }))
  const setValue = (next: T) => setEntry({ key: scopeKey, value: next })
  return [value, setValue, update] as const
}

function useFileCollapseState(
  contentKey: string,
  files: readonly GitFileDiff[],
  viewedStatusOf: (filePath: string) => 'unviewed' | 'viewed' | 'changed',
  collapseGeneration: { readonly collapsed: boolean; readonly id: number } | null,
) {
  const [manualCollapsed, setManualCollapsed, updateManualCollapsed] = useScopedValue<
    ReadonlyMap<string, boolean>
  >(contentKey, new Map())
  const [appliedGenId, setAppliedGenId] = useScopedValue<number>(contentKey, 0)

  if (collapseGeneration !== null && collapseGeneration.id !== appliedGenId) {
    setAppliedGenId(collapseGeneration.id)
    setManualCollapsed(new Map(files.map((file) => [file.path, collapseGeneration.collapsed])))
  }

  const autoCollapse = files.length > AUTO_COLLAPSE_FILE_THRESHOLD
  const collapsedPaths = useMemo(() => {
    const collapsed = new Set<string>()
    for (const file of files) {
      const manual = manualCollapsed.get(file.path)
      if (manual !== undefined) {
        if (manual) collapsed.add(file.path)
        continue
      }
      const status = viewedStatusOf(file.path)
      if (status === 'viewed' || (autoCollapse && status !== 'changed')) {
        collapsed.add(file.path)
      }
    }
    return collapsed
  }, [files, manualCollapsed, viewedStatusOf, autoCollapse])

  const toggleFileCollapse = (filePath: string) => {
    updateManualCollapsed((current) =>
      new Map(current).set(filePath, !collapsedPaths.has(filePath)),
    )
  }

  const setFileCollapsed = (filePath: string, collapsed: boolean) => {
    updateManualCollapsed((current) => new Map(current).set(filePath, collapsed))
  }

  return { collapsedPaths, toggleFileCollapse, setFileCollapsed }
}

export function useDiffReviewBodyModel(input: {
  readonly files: readonly GitFileDiff[]
  readonly contentKey: string
  readonly viewControls?: DiffReviewBodyViewControls
  readonly reviewComments: readonly ReviewCommentWithSnippet[]
  readonly onSetActiveComment: (location: ReviewCommentLocation | null) => void
  readonly onSendMessage: (content: string) => void | Promise<void>
  readonly showToast: (message: string, variant?: 'success' | 'error') => void
  readonly remoteThreads: InlineChangeRequestThreadsState | null
  readonly changeRequestNoun: 'PR' | 'MR'
  readonly changeRequestUrl: string | null
}) {
  const { files, contentKey, viewControls, remoteThreads, changeRequestNoun, changeRequestUrl } =
    input
  const [filterQuery, setFilterQuery] = useScopedValue(contentKey, '')
  const [selectedSinglePath, setSelectedSinglePath] = useScopedValue<string | null>(
    contentKey,
    null,
  )
  const [unresolvedCursor, setUnresolvedCursor] = useScopedValue(contentKey, 0)
  const [lineScrollTarget, , updateLineScrollTarget] = useScopedValue<DiffLineScrollTarget | null>(
    contentKey,
    null,
  )

  const viewedEntries = useLocalViewedFilesStore((state) => state.entries)
  const setLocalViewed = useLocalViewedFilesStore((state) => state.setViewed)

  const filteredFiles = useMemo(
    () =>
      filterDiffFiles(files, {
        query: filterQuery,
        hideTests: viewControls?.hideTests === true,
        hideWhitespace: viewControls?.hideWhitespace === true,
      }),
    [files, filterQuery, viewControls?.hideTests, viewControls?.hideWhitespace],
  )

  const patchHashByPath = useMemo(
    () => new Map(files.map((file) => [file.path, hashPatch(file.diff)] as const)),
    [files],
  )

  const viewedStatusOf = (filePath: string) =>
    localViewedStatus(
      viewedEntries[viewedEntryKey(contentKey, filePath)],
      patchHashByPath.get(filePath) ?? '',
    )

  const viewedCount = files.filter((file) => viewedStatusOf(file.path) === 'viewed').length
  const collapse = useFileCollapseState(
    contentKey,
    filteredFiles,
    viewedStatusOf,
    viewControls?.collapseGeneration ?? null,
  )

  const displayedCodeFiles = useMemo(() => {
    if (viewControls?.singleFileMode !== true || filteredFiles.length === 0) return filteredFiles
    const active =
      filteredFiles.find((file) => file.path === selectedSinglePath) ?? filteredFiles[0]
    return active ? [active] : filteredFiles
  }, [filteredFiles, viewControls?.singleFileMode, selectedSinglePath])

  const remoteThreadList = remoteThreads?.threads ?? EMPTY_THREADS
  const remoteDraftList = remoteThreads?.draftComments ?? EMPTY_DRAFTS
  const openThreads = useMemo(() => unresolvedThreads(remoteThreadList), [remoteThreadList])
  const commentCounts = useMemo(() => {
    const counts = threadCountsByPath(remoteThreadList)
    for (const comment of input.reviewComments) {
      counts.set(comment.filePath, (counts.get(comment.filePath) ?? 0) + 1)
    }
    for (const draft of remoteDraftList) {
      counts.set(draft.path, (counts.get(draft.path) ?? 0) + 1)
    }
    return counts
  }, [remoteThreadList, input.reviewComments, remoteDraftList])

  const handleAskAgentThread = (thread: ChangeRequestReviewThread) => {
    const file = files.find((entry) => entry.path === thread.path)
    const message = formatThreadForAgent(thread, file, {
      ...(changeRequestUrl ? { changeRequestUrl } : {}),
    })
    void Promise.resolve(input.onSendMessage(message)).catch((error: unknown) => {
      if (isReportableSendFailure(error)) {
        input.showToast(
          sendFailureText(error, {
            refused: 'Comment not sent',
            failed: 'Could not send this comment to the agent',
          }),
          'error',
        )
      }
    })
  }

  const handleJumpNextUnresolved = () => {
    if (openThreads.length === 0) return
    const index = unresolvedCursor % openThreads.length
    const target = openThreads[index]
    setUnresolvedCursor(index + 1)
    if (!target || target.path === null || target.line === null) return
    setSelectedSinglePath(target.path)
    collapse.setFileCollapsed(target.path, false)
    updateLineScrollTarget((current) => ({
      filePath: target.path ?? '',
      lineNumber: target.line ?? 1,
      requestId: (current?.requestId ?? 0) + 1,
    }))
  }

  const remoteReview: DiffCodeViewRemoteReview | null =
    remoteThreads === null
      ? null
      : {
          threads: remoteThreadList,
          draftComments: remoteDraftList,
          changeRequestNoun,
          canReply: remoteThreads.canReply,
          canResolve: remoteThreads.canResolve,
          onReplyToThread: remoteThreads.replyToThread,
          onToggleResolveThread: remoteThreads.toggleResolveThread,
          onAskAgentThread: handleAskAgentThread,
          ...(remoteThreads.canAddDraft
            ? {
                onAddToChangeRequest: async (location, body) => {
                  const result = await remoteThreads.addDraftComment(location, body)
                  if (result.ok) {
                    input.onSetActiveComment(null)
                    input.showToast(`Added draft comment to ${changeRequestNoun}.`, 'success')
                  } else {
                    input.showToast(result.error ?? 'Could not save draft comment.', 'error')
                  }
                },
                onDeleteDraftComment: async (commentId) => {
                  const result = await remoteThreads.deleteDraftComment(commentId)
                  if (!result.ok) {
                    input.showToast(result.error ?? 'Could not delete draft comment.', 'error')
                  }
                },
              }
            : {}),
        }

  return {
    filterQuery,
    setFilterQuery,
    filteredFiles,
    displayedCodeFiles,
    viewedStatusOf,
    viewedCount,
    toggleViewed: (filePath: string, nextViewed: boolean) => {
      setLocalViewed(contentKey, filePath, patchHashByPath.get(filePath) ?? '', nextViewed)
      collapse.setFileCollapsed(filePath, nextViewed)
    },
    collapsedPaths: collapse.collapsedPaths,
    toggleFileCollapse: collapse.toggleFileCollapse,
    selectFile: (path: string) => {
      setSelectedSinglePath(path)
      if (collapse.collapsedPaths.has(path)) collapse.setFileCollapsed(path, false)
    },
    commentCountOf: (path: string) => commentCounts.get(path) ?? 0,
    openThreadCount: openThreads.length,
    prDraftCount: remoteDraftList.length,
    lineScrollTarget,
    handleJumpNextUnresolved,
    remoteReview,
  }
}
