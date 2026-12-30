import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AUTO_COLLAPSE_FILE_THRESHOLD,
  changeRequestShortNoun,
  threadCountsByPath,
  useInlineChangeRequestThreads,
} from '@/features/diff-panel/components'
import { hostFilesUrl, hostFileUrl } from './change-request-code-files'
import { ChangeRequestCodePanes } from './ChangeRequestCodePanes'
import { NewCommitsBanner } from './ChangeRequestCodeStates'
import { ChangeRequestCodeToolbar } from './ChangeRequestCodeToolbar'
import { type CodeTabWords, codeTabWords, cutShortText } from './code-tab-words'
import { useReportCodePin } from '../hooks/shown-code-pin'
import { usePinnedCodeReads } from './use-pinned-code-reads'
import { MovedDraftComment } from './ChangeRequestDraftComment'
import { ChangeRequestReviewBar } from './ChangeRequestReviewBar'
import { CodeReviewContext, useCodeReview } from './use-code-review'

export interface ChangeRequestCodeTabProps {
  readonly url: string
  /** detail.headCommit as last read; the tab pins the first non-null one it sees. */
  readonly headCommit: string | null
  readonly provider: SourceControlProviderId | null
  /** What the host can do: no diff hides the tab's code, no `viewedFilesOnHost` its Viewed marks. */
  readonly capabilities: ChangeRequestCapabilities
  /** detail.changedFiles, for the count before the list arrives. */
  readonly changedFiles: number | null
  readonly listHidden: boolean
  /** Null where the page's list cannot sit beside the detail: the toolbar offers no toggle. */
  readonly onToggleList: (() => void) | null
  readonly onOpenLink: (url: string) => void
}

type FocusTarget = 'heading' | 'filter' | 'panes'

/** The ids of the elements focus moves to. */
function useCodeTabIds() {
  const base = useId()
  return {
    tree: `${base}-tree`,
    heading: `${base}-heading`,
    filter: `${base}-filter`,
    panes: `${base}-panes`,
  }
}

/**
 * Where focus goes after a render that takes the focused control away: the narrow tab's tree
 * closing or opening, or "Load new commits" moving the pin.
 */
function useFocusAfterRender(
  ids: Readonly<Record<FocusTarget, string>>,
  treeOpen: boolean,
  pin: string | null,
) {
  const pending = useRef<FocusTarget | null>(null)
  useEffect(() => {
    const target = pending.current
    if (target === null) return
    pending.current = null
    document.getElementById(ids[target])?.focus()
  }, [ids, treeOpen, pin])
  return (target: FocusTarget) => {
    pending.current = target
  }
}

function useCodeTabViewControls(
  files: readonly { readonly path: string }[],
  selectedPath: string | null,
) {
  const [hideWhitespace, setHideWhitespace] = useState(false)
  const [hideTests, setHideTests] = useState(false)
  const [singleFileMode, setSingleFileMode] = useState(false)
  const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [allCollapsed, setAllCollapsed] = useState(false)

  const effectiveCollapsed = useMemo(() => {
    const autoCollapse = files.length > AUTO_COLLAPSE_FILE_THRESHOLD
    const next = new Set(collapsedPaths)
    for (const file of files) {
      if (allCollapsed) {
        next.add(file.path)
        continue
      }
      if (autoCollapse && file.path !== selectedPath && !collapsedPaths.has(file.path)) {
        next.add(file.path)
      }
    }
    return next
  }, [files, selectedPath, collapsedPaths, allCollapsed])

  return {
    hideWhitespace,
    hideTests,
    singleFileMode,
    allCollapsed,
    effectiveCollapsed,
    onToggleHideWhitespace: () => setHideWhitespace((value) => !value),
    onToggleHideTests: () => setHideTests((value) => !value),
    onToggleSingleFileMode: () => setSingleFileMode((value) => !value),
    onToggleCollapseAll: () => {
      const nextCollapsed = !allCollapsed
      setAllCollapsed(nextCollapsed)
      setCollapsedPaths(nextCollapsed ? new Set(files.map((file) => file.path)) : new Set())
    },
    onToggleFileCollapse: (path: string) => {
      setAllCollapsed(false)
      setCollapsedPaths((current) => {
        const next = new Set(current)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
    },
    expandFile: (path: string) => {
      setCollapsedPaths((current) => {
        if (!current.has(path)) return current
        const next = new Set(current)
        next.delete(path)
        return next
      })
    },
  }
}

function buildCutShortNote(
  reads: ReturnType<typeof usePinnedCodeReads>,
  total: number | null,
  words: CodeTabWords,
  onSeeAll: () => void,
) {
  const loaded = reads.files.length
  if (reads.cutShort === null || total === null || loaded >= total || reads.hasMore) return null
  return {
    text: cutShortText(reads.cutShort, { loaded, total }, words),
    seeAll: `See all files on ${words.site}`,
    onSeeAll,
  }
}

function buildRemoteThreadReview(
  inlineThreads: ReturnType<typeof useInlineChangeRequestThreads>,
  provider: SourceControlProviderId | null,
) {
  if (inlineThreads.threads.length === 0) return null
  return {
    threads: inlineThreads.threads,
    changeRequestNoun: changeRequestShortNoun(provider),
    canReply: inlineThreads.canReply,
    canResolve: inlineThreads.canResolve,
    onReplyToThread: inlineThreads.replyToThread,
    onToggleResolveThread: inlineThreads.toggleResolveThread,
  }
}

function CodeTabBody(props: ChangeRequestCodeTabProps & { readonly words: CodeTabWords }) {
  const { url, words, provider, onOpenLink } = props
  const [requestedPath, setRequestedPath] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [treeOpen, setTreeOpen] = useState(false)
  const ids = useCodeTabIds()
  const reads = usePinnedCodeReads(
    url,
    props.headCommit,
    requestedPath,
    props.capabilities.diffAtCommit,
  )
  useReportCodePin(reads.pin)
  const focusAfterRender = useFocusAfterRender(ids, treeOpen, reads.pin)
  const review = useCodeReview(url, reads.pin, props.capabilities, reads.patches)
  const inlineThreads = useInlineChangeRequestThreads({ url, headCommit: reads.pin })
  const viewControls = useCodeTabViewControls(reads.files, reads.selected?.path ?? null)

  const commentCounts = useMemo(() => {
    const counts = threadCountsByPath(inlineThreads.threads)
    for (const draft of review.drafts.comments) {
      counts.set(draft.path, (counts.get(draft.path) ?? 0) + 1)
    }
    return counts
  }, [inlineThreads.threads, review.drafts.comments])

  const setTree = (open: boolean) => {
    if (open === treeOpen) return
    focusAfterRender(open ? 'filter' : 'heading')
    setTreeOpen(open)
  }
  const loadNewCommits = () => {
    focusAfterRender('panes')
    reads.loadNewCommits()
  }
  const cutShort = buildCutShortNote(reads, props.changedFiles, words, () =>
    onOpenLink(hostFilesUrl(provider, url)),
  )
  return (
    <CodeReviewContext value={review}>
      <div className="@container/code flex min-h-0 min-w-0 flex-1 flex-col">
        <ChangeRequestCodeToolbar
          list={
            props.onToggleList === null
              ? null
              : { hidden: props.listHidden, onToggle: props.onToggleList }
          }
          tree={{ open: treeOpen, id: ids.tree, onToggle: () => setTree(!treeOpen) }}
          counts={{
            loaded: reads.files.length,
            total: props.changedFiles,
            listing: reads.firstPageRead,
            hasMore: reads.hasMore,
            viewedCount: review.viewed.count,
            cutShort,
          }}
          viewControls={viewControls}
        />
        <div role="status">
          {reads.moved ? (
            <NewCommitsBanner words={words} pin={reads.pin} onLoad={loadNewCommits} />
          ) : null}
        </div>
        <ChangeRequestReviewBar
          url={url}
          drafts={review.drafts}
          verdicts={review.verdicts}
          pin={reads.pin}
          sent={review.sent}
          outdated={review.outdated}
          words={words}
          onLoadNewCommits={loadNewCommits}
        />
        <MovedDraftComment drafts={review.drafts} />
        <div
          id={ids.panes}
          tabIndex={-1}
          aria-label="Changed files"
          className="flex min-h-0 flex-1 outline-none"
        >
          <ChangeRequestCodePanes
            reads={reads}
            cutShort={cutShort}
            words={words}
            view={{
              treeOpen,
              filter,
              ids,
              hideTests: viewControls.hideTests,
              hideWhitespace: viewControls.hideWhitespace,
              singleFileMode: viewControls.singleFileMode,
              collapsedPaths: viewControls.effectiveCollapsed,
              viewedCount: review.viewed.count,
              viewedStatusOf: (path) => review.viewed.statusOf(path),
              commentCountOf: (path) => commentCounts.get(path) ?? 0,
            }}
            remoteReview={buildRemoteThreadReview(inlineThreads, provider)}
            actions={{
              onFilterChange: setFilter,
              onOpenFile: (path) => {
                setRequestedPath(path)
                viewControls.expandFile(path)
                setTree(false)
              },
              onCloseTree: () => setTree(false),
              onLoadNewCommits: loadNewCommits,
              onOpenRequest: () => onOpenLink(url),
              onOpenFileOnHost: (path) => {
                void hostFileUrl(provider, url, path).then(onOpenLink, () => onOpenLink(url))
              },
              onToggleFileCollapse: viewControls.onToggleFileCollapse,
            }}
          />
        </div>
      </div>
    </CodeReviewContext>
  )
}

/**
 * The Code tab of a change request's detail (issue #702, stories 38, 42, 43 and 45): the changed
 * files as a tree beside one file's changes, pinned to the head the tab opened on. A tab body: it
 * fills its container and lays out by the container's width (`@container/code`), so a narrow pane
 * shows the tree behind a Files toggle. Load it in its own chunk:
 * `lazy(() => import('./code/ChangeRequestCodeTab').then((module) => ({ default: module.ChangeRequestCodeTab })))`.
 */
export function ChangeRequestCodeTab(props: ChangeRequestCodeTabProps) {
  // Drawn only where the host lists changed files (`detailTabsFor`); a files read the host still
  // refuses says so in the panes (`CodeUnavailable`).
  return <CodeTabBody {...props} words={codeTabWords(props.provider, props.url)} />
}
