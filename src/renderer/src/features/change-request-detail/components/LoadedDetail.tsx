import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import { TabReading, useOpenProviderLink } from '@/features/change-request-inspector/components'
import {
  useChangeRequestCommits,
  useChangeRequestDetailChecks,
} from '@/queries/change-request-page-sections'
import { useChangeRequestConversation } from '@/queries/change-request-reads'
import { useNow } from '@/shared/hooks/useNow'
import { ShownCodePinContext } from '../hooks/shown-code-pin'
import { useDetailTab } from '../hooks/use-detail-tab'
import { type DetailTab, detailTabsFor, shownDetailTab } from '../model/detail-tab'
import { canEditRequest } from '../model/detail-actions'
import { detailTabCounts } from '../model/detail-tab-counts'
import { pageContext, readRequestAgain } from '../model/page-context'
import type { ChangeRequestDetailProps } from './ChangeRequestDetail'
import { DescriptionEditor } from './DescriptionEditor'
import { DetailCommitsTab } from './DetailCommitsTab'
import { DetailFacts } from './DetailFacts'
import { DetailHeader } from './DetailHeader'
import { DetailTabs } from './DetailTabs'

/* The heavy tab bodies load when their tab first shows: Markdown, the log viewer, the diff. */
const DetailConversationTab = lazy(() =>
  import('./DetailConversationTab').then((module) => ({ default: module.DetailConversationTab })),
)
const DetailChecksTab = lazy(() =>
  import('./DetailChecksTab').then((module) => ({ default: module.DetailChecksTab })),
)

const ChangeRequestCodeTab = lazy(() =>
  import('../code/ChangeRequestCodeTab').then((module) => ({
    default: module.ChangeRequestCodeTab,
  })),
)

type LoadedDetailProps = ChangeRequestDetailProps & { readonly page: ChangeRequestPageDetail }

export function LoadedDetail({ url, page, onClose, listHidden, onToggleList }: LoadedDetailProps) {
  const { detail, capabilities } = page
  const queryClient = useQueryClient()
  const now = useNow()
  const openLink = useOpenProviderLink('')
  const asked = useDetailTab()
  const tabs = detailTabsFor(capabilities)
  // A tab the host cannot fill is not drawn; a link to one opens the first tab there is.
  const tab = shownDetailTab(asked.tab, tabs)
  // The head the Code tab shows, while it shows: the header's new-commits sentence waits for it.
  const [codePin, setCodePin] = useState<string | null>(null)
  // The page's checks read again every minute and on focus. The Checks tab's body reads the same
  // query, so it shows each new read while the detail is open. Nothing is read from a host that
  // cannot answer it.
  const checks = useChangeRequestDetailChecks(capabilities.checks ? url : null).outcome
  const conversation = useChangeRequestConversation(capabilities.activity ? url : null).outcome
  const commits = useChangeRequestCommits(capabilities.commits ? url : null, null).outcome
  const context = pageContext(detail.repository.provider, () => readRequestAgain(queryClient, url))
  const checkList = checks?.ok === true ? checks.value.checks : null
  const activity = conversation?.ok === true ? conversation.value : null
  const commitCount = commits?.ok === true ? commits.value.totalCount : null
  const renderTab = (shown: DetailTab) => {
    if (shown === 'conversation') {
      return (
        <DetailConversationTab
          url={url}
          context={context}
          description={{
            author: detail.author,
            body: detail.body,
            editor: canEditRequest(page)
              ? (close) => <DescriptionEditor page={page} onClose={close} />
              : null,
          }}
          activity={capabilities.activity}
        />
      )
    }
    if (shown === 'checks') {
      return <DetailChecksTab url={url} context={context} logs={capabilities.checkLogs} />
    }
    if (shown === 'commits') return <DetailCommitsTab url={url} context={context} />
    return (
      <ChangeRequestCodeTab
        url={url}
        headCommit={detail.headCommit}
        provider={detail.repository.provider}
        capabilities={capabilities}
        changedFiles={detail.changedFiles}
        listHidden={listHidden}
        onToggleList={onToggleList}
        onOpenLink={openLink}
      />
    )
  }
  return (
    <ShownCodePinContext value={{ pin: codePin, onPin: setCodePin }}>
      <DetailHeader
        page={page}
        commitCount={commitCount}
        headChecks={checks?.ok === true ? checks.value : null}
        now={now}
        onClose={onClose}
      >
        <DetailFacts page={page} checks={checkList} activity={activity} />
      </DetailHeader>
      <DetailTabs
        tabs={tabs}
        selected={tab}
        onSelect={asked.select}
        counts={detailTabCounts({
          activity,
          checks: checkList,
          changedFiles: detail.changedFiles,
          commits: commitCount,
        })}
        renderTab={(shown) => (
          <Suspense fallback={<TabReading>Loading…</TabReading>}>{renderTab(shown)}</Suspense>
        )}
      />
    </ShownCodePinContext>
  )
}
