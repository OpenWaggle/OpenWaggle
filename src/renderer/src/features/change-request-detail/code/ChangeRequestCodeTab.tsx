import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { useEffect, useId, useRef, useState } from 'react'
import { hostFilesUrl, hostFileUrl } from './change-request-code-files'
import { ChangeRequestCodePanes, CodeUnavailable } from './ChangeRequestCodePanes'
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

  const setTree = (open: boolean) => {
    if (open === treeOpen) return
    focusAfterRender(open ? 'filter' : 'heading')
    setTreeOpen(open)
  }
  const loadNewCommits = () => {
    focusAfterRender('panes')
    reads.loadNewCommits()
  }
  const total = props.changedFiles
  const loaded = reads.files.length
  const cutShort =
    reads.cutShort !== null && total !== null && loaded < total && !reads.hasMore
      ? {
          text: cutShortText(reads.cutShort, { loaded, total }, words),
          seeAll: `See all files on ${words.site}`,
          onSeeAll: () => onOpenLink(hostFilesUrl(provider, url)),
        }
      : null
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
        />
        {/* Always mounted, so the banner is announced when the head moves. */}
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
            view={{ treeOpen, filter, ids }}
            actions={{
              onFilterChange: setFilter,
              onOpenFile: (path) => {
                setRequestedPath(path)
                setTree(false)
              },
              onCloseTree: () => setTree(false),
              onLoadNewCommits: loadNewCommits,
              onOpenRequest: () => onOpenLink(url),
              onOpenFileOnHost: (path) => {
                void hostFileUrl(provider, url, path).then(onOpenLink, () => onOpenLink(url))
              },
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
  const words = codeTabWords(props.provider, props.url)
  if (!props.capabilities.diff) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <CodeUnavailable words={words} onOpenRequest={() => props.onOpenLink(props.url)} />
      </div>
    )
  }
  return <CodeTabBody {...props} words={words} />
}
