import { faviconUrlForHost, normalizeHostname } from '@shared/utils/favicon'
import { Globe } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'

const failedFaviconHosts = new Set<string>()

function GitHubHostIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="github" viewBox="0 0 16 16" className={className}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M8 0C3.58 0 0 3.58 0 8C0 11.54 2.29 14.53 5.47 15.59C5.87 15.66 6.02 15.42 6.02 15.21C6.02 15.02 6.01 14.39 6.01 13.72C4 14.09 3.48 13.23 3.32 12.78C3.23 12.55 2.84 11.84 2.5 11.65C2.22 11.5 1.82 11.13 2.49 11.12C3.12 11.11 3.57 11.7 3.72 11.94C4.44 13.15 5.59 12.81 6.05 12.6C6.12 12.08 6.33 11.73 6.56 11.53C4.78 11.33 2.92 10.64 2.92 7.58C2.92 6.71 3.23 5.99 3.74 5.43C3.66 5.23 3.38 4.41 3.82 3.31C3.82 3.31 4.49 3.1 6.02 4.13C6.66 3.95 7.34 3.86 8.02 3.86C8.7 3.86 9.38 3.95 10.02 4.13C11.55 3.09 12.22 3.31 12.22 3.31C12.66 4.41 12.38 5.23 12.3 5.43C12.81 5.99 13.12 6.7 13.12 7.58C13.12 10.65 11.25 11.33 9.47 11.53C9.76 11.78 10.01 12.26 10.01 13.01C10.01 14.08 10 14.94 10 15.21C10 15.42 10.15 15.67 10.55 15.59C13.71 14.53 16 11.53 16 8C16 3.58 12.42 0 8 0Z"
      />
    </svg>
  )
}

function GitLabHostIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="gitlab" viewBox="0 0 32 32" className={className}>
      <path
        className="brand-gitlab-dark"
        d="m31.46 12.78-.04-.12-4.35-11.35A1.14 1.14 0 0 0 25.94.6c-.24 0-.47.1-.66.24-.19.15-.33.36-.39.6l-2.94 9h-11.9l-2.94-9A1.14 1.14 0 0 0 6.07.58a1.15 1.15 0 0 0-1.14.72L.58 12.68l-.05.11a8.1 8.1 0 0 0 2.68 9.34l.02.01.04.03 6.63 4.97 3.28 2.48 2 1.52a1.35 1.35 0 0 0 1.62 0l2-1.52 3.28-2.48 6.67-5h.02a8.09 8.09 0 0 0 2.7-9.36Z"
      />
      <path
        className="brand-gitlab-mid"
        d="m31.46 12.78-.04-.12a14.75 14.75 0 0 0-5.86 2.64l-9.55 7.24 6.09 4.6 6.67-5h.02a8.09 8.09 0 0 0 2.67-9.36Z"
      />
      <path
        className="brand-gitlab-light"
        d="m9.9 27.14 3.28 2.48 2 1.52a1.35 1.35 0 0 0 1.62 0l2-1.52 3.28-2.48-6.1-4.6-6.07 4.6Z"
      />
      <path
        className="brand-gitlab-mid"
        d="M6.44 15.3a14.71 14.71 0 0 0-5.86-2.63l-.05.12a8.1 8.1 0 0 0 2.68 9.34l.02.01.04.03 6.63 4.97 6.1-4.6-9.56-7.24Z"
      />
    </svg>
  )
}

function TanStackSourceHostIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-brand-icon="tanstack-source"
      viewBox="-9.9 0 83.84 83.84"
      className={className}
    >
      <path
        fill="currentColor"
        d="M32.02,0c23.15,0,32.02,14.33,32.02,41.92s-8.87,41.92-32.02,41.92S0,69.53,0,41.92C0,14.33,8.87,0,32.02,0ZM42.61,61.08c-3.01,0-4.65.82-5.97,1.48-1.14.57-2.03,1.02-4.01,1.02s-2.87-.45-4.01-1.02c-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97,1.48c-1.14.57-2.03,1.02-4.01,1.02v4.37c3.01,0,4.65-.82,5.97-1.48,1.14-.57,2.03-1.02,4.01-1.02s2.87.45,4.01,1.02c1.32.66,2.96,1.48,5.97,1.48s4.65-.82,5.97-1.48c1.14-.57,2.03-1.02,4.01-1.02s2.87.45,4.01,1.02c1.32.66,2.96,1.48,5.97,1.48v-4.37c-1.97,0-2.87-.45-4.01-1.02-1.32-.66-2.96-1.48-5.97-1.48ZM44.04,17.29c2.27-2.05,0-5.76-2.84-4.64-1.57.63-3.05,1.53-4.37,2.72-2.06,1.87-3.45,4.22-4.2,6.78-.75-2.56-2.14-4.91-4.2-6.78-1.32-1.18-2.8-2.09-4.37-2.72-2.84-1.12-5.11,2.59-2.84,4.64l8.33,7.52c-2.72-1.84-6-2.93-9.54-2.93-1.93,0-3.78.31-5.52.91-2.92.99-2.11,5.35.96,5.35h11.62c-2.56.49-4.99,1.63-7.03,3.45-1.32,1.18-2.36,2.56-3.14,4.07-1.41,2.71,2.05,5.34,4.32,3.31l9.38-8.45-.7,23.25c0,.28-.16.55-.37.78-.3-.13-.58-.27-.9-.43-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97,1.48c-1.14.57-2.03,1.02-4.01,1.02v4.37c3.01,0,4.65-.82,5.97-1.48,1.14-.57,2.03-1.02,4.01-1.02s2.87.45,4.01,1.02c1.32.66,2.96,1.48,5.97,1.48s4.65-.82,5.97-1.48c1.14-.57,2.03-1.02,4.01-1.02s2.87.45,4.01,1.02c1.32.66,2.96,1.48,5.97,1.48v-4.37c-1.97,0-2.87-.45-4.01-1.02v-.02c-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97,1.48c-.34.16-.66.33-.99.46-.25-.22-.4-.51-.42-.81l-.7-23.37,9.51,8.58c2.27,2.05,5.73-.58,4.32-3.31-.78-1.5-1.82-2.89-3.14-4.07-2.03-1.84-4.46-2.96-7.03-3.45h11.62c3.08,0,3.87-4.35.96-5.35-1.73-.58-3.59-.91-5.52-.91-3.53,0-6.8,1.09-9.54,2.93l8.33-7.52Z"
      />
    </svg>
  )
}

function renderBrandHostIcon(host: string, className: string) {
  if (host === 'github.com') return <GitHubHostIcon className={className} />
  if (host === 'gitlab.com') return <GitLabHostIcon className={className} />
  if (host === 'source.tanstack.com') return <TanStackSourceHostIcon className={className} />
  return null
}

/**
 * Renders a brand SVG for known public source-control hosts, a public website's favicon via
 * `faviconUrlForHost`, or a crisp Lucide Globe fallback when the host is private or fails to load.
 */
export function WebsiteFavicon({
  host,
  className,
}: {
  readonly host: string
  readonly className?: string
}) {
  const normalized = normalizeHostname(host)
  const [failedHost, setFailedHost] = useState<string | null>(null)
  const iconClassName = cn('markdown-link-icon', className)
  const brandIcon = renderBrandHostIcon(normalized, iconClassName)
  if (brandIcon !== null) return brandIcon

  const faviconUrl = faviconUrlForHost(normalized)
  if (faviconUrl === null || failedHost === normalized || failedFaviconHosts.has(normalized)) {
    return <Globe aria-hidden="true" data-favicon-fallback="globe" className={iconClassName} />
  }

  return (
    <img
      src={faviconUrl}
      alt=""
      aria-hidden="true"
      loading="lazy"
      draggable={false}
      data-website-favicon={normalized}
      className={cn(iconClassName, 'rounded-xs')}
      onError={() => {
        failedFaviconHosts.add(normalized)
        setFailedHost(normalized)
      }}
    />
  )
}

export function resetFailedFaviconHostsForTests() {
  failedFaviconHosts.clear()
}
