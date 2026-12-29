import { resolveExternalWebLinkOrigin } from '@shared/utils/favicon'
import { resolveConfiguredSourceControlProvider } from '@shared/utils/link-brand-icon'
import type { ReactNode } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { WebsiteFavicon } from '@/shared/ui/icons/WebsiteFavicon'

/** GitHub/TanStack Source `/pull/12` or `/issues/12`, GitLab `/-/merge_requests/12` or `/-/issues/12`. */
const CHANGE_REQUEST_LINK =
  /^https?:\/\/[^/]+\/.+\/(?:pull|issues|-\/merge_requests|-\/issues)\/\d+(?:[/?#]|$)/u

export function ChatExternalWebLink({
  href,
  webHost,
  hasText,
  renderContent,
  children,
}: {
  readonly href: string
  readonly webHost: string
  readonly hasText: boolean
  readonly renderContent: (icon: ReactNode) => ReactNode
  readonly children: ReactNode
}) {
  const webOrigin = resolveExternalWebLinkOrigin(href)
  const hostLookupKey = webOrigin ? webOrigin.replace(/^https?:\/\//u, '') : webHost
  const configuredProvider = usePreferencesStore((state) =>
    resolveConfiguredSourceControlProvider(hostLookupKey, state.settings),
  )

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      // Marks a pull or merge request: the transcript previews it (`ChangeRequestLinkScope`).
      data-change-request-link={CHANGE_REQUEST_LINK.test(href) || undefined}
    >
      {hasText
        ? renderContent(
            <WebsiteFavicon host={webHost} href={href} configuredProvider={configuredProvider} />,
          )
        : children}
    </a>
  )
}
