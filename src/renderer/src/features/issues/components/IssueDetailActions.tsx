import type { IssueLinkedSession, IssuePageDetail } from '@shared/types/issue-page'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Ellipsis, ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { refreshIssuesPage } from '@/queries/issue-page'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'
import { httpsUrlOrNull, trackerDisplayName } from '../lib/issue-presentation'
import { IssueDetailWatch } from './IssueDetailWatch'
import { IssueStateAction } from './IssueDetailMetadata'
import { IssueWorkOnButton } from './IssueWorkOnButton'

const COPIED_RESET_MS = 2000

/** "Copy link" and "Refresh issue", behind the ⋯ the design ends the actions with. */
function IssueMoreActions({ page }: { readonly page: IssuePageDetail }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { spinning, trigger } = useRefreshFeedback(refreshing)
  const { detail } = page

  function copyLink() {
    api.copyToClipboard(detail.url)
    setCopied(true)
    window.setTimeout(() => setCopied(false), COPIED_RESET_MS)
    setOpen(false)
  }

  async function refresh() {
    setOpen(false)
    if (refreshing) return
    trigger()
    setRefreshing(true)
    try {
      await refreshIssuesPage(queryClient, detail.url)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      ariaLabel="More issue actions"
      className="min-w-40 py-1"
      trigger={
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label="More issue actions"
          title="More actions"
          aria-busy={refreshing}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis
            className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
            aria-hidden="true"
          />
        </Button>
      }
    >
      <Button
        variant="row"
        size="xs"
        radius="none"
        role="menuitem"
        onClick={copyLink}
        className="min-h-8 gap-2 px-3"
      >
        {copied ? (
          <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />
        ) : (
          <Copy aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span>{copied ? 'Link copied' : 'Copy link'}</span>
      </Button>
      <Button
        variant="row"
        size="xs"
        radius="none"
        role="menuitem"
        onClick={() => void refresh()}
        className="min-h-8 gap-2 px-3"
      >
        <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" />
        <span>Refresh issue</span>
      </Button>
    </Popover>
  )
}

/**
 * The issue's actions on one line, in the order the design draws them: Work on this, Close issue
 * (or Reopen), Watch, the host's own page, and ⋯.
 */
export function IssueDetailActions({
  page,
  linked,
}: {
  readonly page: IssuePageDetail
  readonly linked: readonly IssueLinkedSession[]
}) {
  const showToast = useUIStore((state) => state.showToast)
  const [notice, setNotice] = useState<string | null>(null)
  const { detail } = page
  const site = trackerDisplayName(detail.tracker)
  const safeExternalUrl = httpsUrlOrNull(detail.url)

  function openExternal() {
    if (safeExternalUrl === null) {
      showToast('This issue link is not a valid https URL.', 'error')
      return
    }
    void openWorkspaceWebLink('', safeExternalUrl).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not open this link.'), 'error')
    })
  }

  return (
    <div className="mt-2.5 flex flex-wrap items-start gap-1.5">
      <IssueWorkOnButton page={page} onNotice={setNotice} />
      <IssueStateAction page={page} />
      <IssueDetailWatch url={detail.url} linked={linked} />
      <Button
        variant="secondary"
        size="xs"
        disabled={safeExternalUrl === null}
        aria-label={`Open on ${site}`}
        title={`Open on ${site}`}
        leftIcon={<ExternalLink aria-hidden="true" className="size-3.5" />}
        onClick={openExternal}
      >
        {site}
      </Button>
      <IssueMoreActions page={page} />
      {notice === null ? null : (
        <p role="alert" className="w-full text-xs text-error-text">
          {notice}
        </p>
      )}
    </div>
  )
}
