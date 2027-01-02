import { CircleDot } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { isEscapeOutsideTextEntry, useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { cn } from '@/shared/lib/cn'
import { useIssueSelection } from '../hooks/useIssueSelection'
import { useIssuesListQuery } from '../hooks/useIssuesListQuery'
import { useIssuesPageLayout } from '../hooks/useIssuesPageLayout'
import { CreateIssueDialog } from './CreateIssueDialog'
import { IssueDetail } from './IssueDetail'
import { IssueRemovedView } from './IssueSavedViews'
import { IssuesFilterBar } from './IssuesFilterBar'
import { IssuesHeaderControls } from './IssuesHeaderControls'
import { IssuesList } from './IssuesList'
import { IssuesViewTabs } from './IssuesViewTabs'
import { focusIssueRowOf } from './issue-rows-focus'

const OWN_ESCAPE = '[role="menu"], [role="listbox"], [role="dialog"], dialog'

function focusLeftWith(detail: HTMLElement | null) {
  const focused = document.activeElement
  return focused === null || focused === document.body || Boolean(detail?.contains(focused))
}

function leavesIssue(event: KeyboardEvent) {
  if (!isEscapeOutsideTextEntry(event)) return false
  const target = event.target
  return !(target instanceof Element && target.closest(OWN_ESCAPE) !== null)
}

function NoIssueOpen() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <CircleDot aria-hidden="true" className="size-6 text-text-tertiary" />
      <p className="max-w-xs text-xs text-text-tertiary">Choose an issue to read it here.</p>
    </div>
  )
}

/** The list's column at each layout, as the design's windows size it; the narrow page has one pane. */
const LIST_WIDTH = {
  narrow: '',
  tight: 'w-56',
  compact: 'w-72',
  beside: 'w-85',
  wide: 'w-96',
} as const

/**
 * The Issues page (#702 stories 63-66): master-detail split layout with narrow drill-in, view tabs,
 * state switcher, saved views, capability-gated filters, full issue detail, and Create Issue with
 * GitHub YAML forms and GitLab/GitHub Markdown templates.
 */
export function IssuesPage() {
  const list = useIssuesListQuery()
  const { selected, open, close } = useIssueSelection()
  const { ref, layout } = useIssuesPageLayout()
  const [listHidden, setListHidden] = useState(false)
  const [creating, setCreating] = useState(false)
  const idPrefix = useId()
  const listRef = useRef<HTMLElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const shownIssue = useRef<string | null>(null)

  const narrow = layout === 'narrow'
  const showList = narrow ? selected === null : !listHidden || selected === null
  const showDetail = !narrow || selected !== null

  useEscapeHotkey(close, {
    enabled: narrow && selected !== null && !creating,
    shouldHandle: leavesIssue,
  })

  useEffect(() => {
    const previous = shownIssue.current
    shownIssue.current = selected
    if (selected === null) {
      if (previous !== null && focusLeftWith(detailRef.current)) {
        focusIssueRowOf(listRef.current, previous)
      }
      return
    }
    if (narrow && !detailRef.current?.contains(document.activeElement)) {
      detailRef.current?.focus()
    }
  }, [selected, narrow])

  return (
    <div ref={ref} data-layout={layout} className="flex min-h-0 min-w-0 flex-1 bg-bg">
      <IssuesHeaderControls
        result={list.result}
        refreshing={list.refreshing}
        selected={selected}
        onNewIssue={() => setCreating(true)}
      />
      <section
        ref={listRef}
        aria-label="Issues"
        hidden={!showList}
        className={cn(
          'flex min-h-0 min-w-0 flex-col',
          narrow ? 'flex-1' : 'shrink-0 border-r border-border',
          LIST_WIDTH[layout],
        )}
      >
        <IssuesViewTabs hosts={list.result?.hosts ?? []} idPrefix={idPrefix} />
        <IssueRemovedView />
        <IssuesFilterBar result={list.result} />
        <IssuesList
          key={`${list.view}:${list.state}`}
          list={list}
          selected={selected}
          panelId={`${idPrefix}-panel`}
          tabId={`${idPrefix}-tab-${list.view}`}
          onOpen={open}
        />
      </section>
      <section
        ref={detailRef}
        aria-label="Issue"
        tabIndex={-1}
        hidden={!showDetail}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {selected === null ? (
          <NoIssueOpen />
        ) : (
          <IssueDetail
            key={selected}
            url={selected}
            listHidden={!showList}
            onClose={close}
            onToggleList={narrow ? null : () => setListHidden(!listHidden)}
          />
        )}
      </section>
      {creating ? (
        <CreateIssueDialog
          result={list.result}
          onClose={() => setCreating(false)}
          onCreated={open}
        />
      ) : null}
    </div>
  )
}
