import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import type { SourceControlProviderId } from '@shared/types/git'
import { linkedChangeRequestIdentityFromUrl } from '@shared/utils/change-request-url'
import {
  changeRequestSite,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { ExternalLink } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import type { SourceControlAttentionNotice } from '@/features/session-summary/components'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'

/*
 * What a tab body needs from its container besides the request URL: where web links open, which
 * provider's words to use, and how to re-check source control after a fix.
 */
export interface InspectorContext {
  /** Web-link owner (the Session), so the provider's page opens wherever the person's links open. */
  readonly ownerKey: string
  readonly provider: SourceControlProviderId | null
  readonly terminal: ComponentProps<typeof SourceControlAttentionNotice>['terminal']
  readonly onRecheck: () => Promise<void> | void
  /** Times as ages ("3h ago") rather than clock times, as the Pull requests page shows them. */
  readonly relativeTimes?: boolean
  /** The code a review thread was written on, shown at the top of the open thread. */
  readonly threadContext?: (thread: ChangeRequestReviewThread) => ReactNode
  /**
   * Actions beside a comment's reactions, such as asking the agent about a review comment
   * (story 30); nothing is drawn when absent or when it renders nothing.
   */
  readonly commentActions?: (comment: ChangeRequestComment) => ReactNode
}

/**
 * The site a request is on. `provider` is the one the Host read the request through, so it is
 * named on any host. Without one, the address says it as the Summary's rows say it
 * (`changeRequestSite`): its provider on that provider's public host, else its host, since a path
 * shape alone does not make a self-hosted server GitLab's.
 */
export function providerName(provider: SourceControlProviderId | null, url: string) {
  if (provider !== null) return getChangeRequestTerminology(provider).providerName
  return changeRequestSite(providerOfUrl(url), url, 'address') ?? 'the provider'
}

function hostOf(url: string) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The site a link of the request opens: the request's site for a link on its host, else the
 * link's host name, such as github.com for a TanStack Source check copied from GitHub.
 */
export function linkSiteName(provider: SourceControlProviderId | null, url: string, link: string) {
  const host = hostOf(link)
  return host === null || host === hostOf(url) ? providerName(provider, url) : host
}

/**
 * The provider a request's address names by its shape: GitLab's and TanStack Source's on any host,
 * GitHub's on a GitHub host. Null for an address no provider's shape fits.
 */
export function providerOfUrl(url: string) {
  const provider: SourceControlProviderId | null =
    linkedChangeRequestIdentityFromUrl(url)?.provider ?? null
  return provider
}

/** "Open on GitHub", or "Open on git.example.org" for an address the Host has not read. */
export function openOnLabel(provider: SourceControlProviderId | null, url: string) {
  return `Open on ${providerName(provider, url)}`
}

export function requestNoun(provider: SourceControlProviderId | null) {
  return getChangeRequestTerminology(provider).singular
}

export function useOpenProviderLink(ownerKey: string) {
  const showToast = useUIStore((state) => state.showToast)
  return (url: string) => {
    void openWorkspaceWebLink(ownerKey, url).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not open this link.'), 'error')
    })
  }
}

/** An icon button that opens one item on the provider's site; `label` names the item and the site. */
export function ProviderLinkButton({
  ownerKey,
  url,
  label,
}: {
  readonly ownerKey: string
  readonly url: string
  readonly label: string
}) {
  const open = useOpenProviderLink(ownerKey)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-text-tertiary"
      aria-label={label}
      title={label}
      onClick={() => open(url)}
    >
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </Button>
  )
}

/** A tab's first read, in a line that keeps its place when the answer arrives. */
export function TabReading({ children }: { readonly children: string }) {
  return (
    <output aria-live="polite" className="block px-4 py-3 text-sm text-text-tertiary">
      {children}
    </output>
  )
}

/** Says that the host holds more than the read took, with the way to see all of it. */
export function TruncatedNote({
  context,
  url,
  what,
}: {
  readonly context: InspectorContext
  readonly url: string
  readonly what: string
}) {
  const open = useOpenProviderLink(context.ownerKey)
  const site = providerName(context.provider, url)
  return (
    <p className="mx-4 mb-3 rounded-md border border-border px-3 py-2 text-xs text-text-secondary">
      {site} has more {what} than OpenWaggle read.{' '}
      <Button variant="link" size="none" className="text-xs" onClick={() => open(url)}>
        See all on {site}
      </Button>
    </p>
  )
}
