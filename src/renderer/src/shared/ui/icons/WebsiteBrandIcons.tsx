/**
 * Crisp inline brand SVG marks for public & self-hosted source-control and developer-tool links.
 * Colors come from CSS variables in `globals.css` (zero raw hex values in TSX).
 */
import type { WebsiteBrandIconKind } from '@shared/utils/link-brand-icon'

function GitHubBrandIcon({ className }: { readonly className?: string }) {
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

function GitLabBrandIcon({ className }: { readonly className?: string }) {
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

function TanStackSourceBrandIcon({ className }: { readonly className?: string }) {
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

function BitbucketBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="bitbucket" viewBox="0 0 16 16" className={className}>
      <path
        className="brand-atlassian-primary"
        d="M1.46 2a.52.52 0 0 0-.52.6l1.79 10.88a.7.7 0 0 0 .68.58h8.7a.52.52 0 0 0 .52-.44L14.42 2.6a.52.52 0 0 0-.52-.6H1.46Zm7.74 7.95H6.12l-.83-4.34h4.73l-.82 4.34Z"
      />
      <path
        className="brand-atlassian-accent"
        d="M13.68 5.61H10.02l-.82 4.34H6.12l-3.19 3.79a.7.7 0 0 0 .48.32h8.7a.52.52 0 0 0 .52-.44l1.05-8.01Z"
      />
    </svg>
  )
}

function JiraBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="jira" viewBox="0 0 16 16" className={className}>
      <path
        className="brand-atlassian-primary"
        d="M14.74 1H7.78a3.13 3.13 0 0 0 3.13 3.13h1.28v1.23a3.13 3.13 0 0 0 3.13 3.13V1.58A.58.58 0 0 0 14.74 1Z"
      />
      <path
        className="brand-atlassian-accent"
        d="M11.3 4.46H4.34a3.13 3.13 0 0 0 3.13 3.13h1.28v1.24a3.13 3.13 0 0 0 3.13 3.12V5.04a.58.58 0 0 0-.58-.58Z"
      />
      <path
        className="brand-atlassian-soft"
        d="M7.86 7.92H.9a3.13 3.13 0 0 0 3.13 3.13h1.28v1.24a3.13 3.13 0 0 0 3.13 3.12V8.5a.58.58 0 0 0-.58-.58Z"
      />
    </svg>
  )
}

function ConfluenceBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="confluence" viewBox="0 0 16 16" className={className}>
      <path
        className="brand-atlassian-accent"
        d="M1.46 11.46c-.2.33-.42.71-.61 1.02a.54.54 0 0 0 .19.74l3.15 1.94a.54.54 0 0 0 .74-.18c.16-.27.36-.61.59-.99 1.56-2.57 3.13-2.26 5.95-.9l3.12 1.49a.54.54 0 0 0 .72-.27l1.51-3.38a.54.54 0 0 0-.27-.72c-.66-.31-1.97-.93-3.16-1.5-4.3-2.08-7.95-1.95-11.93 2.75Z"
      />
      <path
        className="brand-atlassian-primary"
        d="M14.54 4.54c.2-.33.42-.71.61-1.02a.54.54 0 0 0-.19-.74L11.81.84a.54.54 0 0 0-.74.18c-.16.27-.36.61-.59.99-1.56 2.57-3.13 2.26-5.95.9L1.41 1.42a.54.54 0 0 0-.72.27L-.82 5.07a.54.54 0 0 0 .27.72c.66.31 1.97.93 3.16 1.5 4.3 2.08 7.95 1.95 11.93-2.75Z"
      />
    </svg>
  )
}

function LinearBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="linear" viewBox="0 0 16 16" className={className}>
      <path
        className="brand-linear-primary"
        d="M1.12 8.78a6.94 6.94 0 0 0 6.1 6.1L1.12 8.78Zm-.1-2.06 8.26 8.26c.56-.1 1.1-.27 1.6-.49L1.51 5.12c-.22.5-.39 1.04-.49 1.6Zm1.37-3.01 9.9 9.9c.39-.28.75-.6 1.08-.95L3.34 2.63c-.35.33-.67.69-.95 1.08ZM4.63 1.79l9.58 9.58A6.96 6.96 0 0 0 4.63 1.79Z"
      />
    </svg>
  )
}

function NotionBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="notion" viewBox="0 0 16 16" className={className}>
      <path
        fill="currentColor"
        d="M2.6 1.9c.52.42.72.39 1.7.32l9.28-.56c.2 0 .03-.2-.03-.23L12.01.32c-.46-.35-1.08-.75-2.25-.65L1.25.29c-.32.03-.39.19-.26.32l1.6 1.29Zm.56 2.2v9.78c0 .52.26.72.85.68l10.22-.59c.59-.03.65-.39.65-.82V3.42c0-.42-.16-.65-.52-.62l-10.68.62c-.39.03-.52.23-.52.68Zm9.97.52c.07.29 0 .59-.29.62l-.49.1v7.24c-.42.23-.82.36-1.14.36-.52 0-.65-.16-1.04-.65L7.12 7.5v4.63l1.04.23s0 .59-.82.59l-2.25.13c-.07-.13 0-.46.23-.52l.59-.16V6.15l-.82-.07c-.07-.29.1-.72.55-.75l2.41-.16 3.16 4.83V5.73l-.88-.1c-.07-.36.2-.62.52-.65l2.28-.36Z"
      />
    </svg>
  )
}

function FigmaBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="figma" viewBox="0 0 16 16" className={className}>
      <path className="brand-figma-red" d="M5.5 1a2.5 2.5 0 0 0 0 5H8V1H5.5Z" />
      <path className="brand-figma-coral" d="M8 1v5h2.5a2.5 2.5 0 0 0 0-5H8Z" />
      <path className="brand-figma-purple" d="M5.5 6a2.5 2.5 0 0 0 0 5H8V6H5.5Z" />
      <path className="brand-figma-blue" d="M10.5 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" />
      <path className="brand-figma-green" d="M5.5 11a2.5 2.5 0 1 0 2.5 2.5V11H5.5Z" />
    </svg>
  )
}

function SlackBrandIcon({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" data-brand-icon="slack" viewBox="0 0 16 16" className={className}>
      <path
        className="brand-slack-blue"
        d="M3.6 10a1.5 1.5 0 1 1-1.5-1.5h1.5V10Zm.75 0a1.5 1.5 0 1 1 3 0v3.75a1.5 1.5 0 1 1-3 0V10Z"
      />
      <path
        className="brand-slack-green"
        d="M5.85 3.6a1.5 1.5 0 1 1 1.5-1.5v1.5h-1.5Zm0 .75a1.5 1.5 0 1 1 0 3H2.1a1.5 1.5 0 1 1 0-3h3.75Z"
      />
      <path
        className="brand-slack-yellow"
        d="M12.25 5.85a1.5 1.5 0 1 1 1.5 1.5h-1.5v-1.5Zm-.75 0a1.5 1.5 0 1 1-3 0V2.1a1.5 1.5 0 1 1 3 0v3.75Z"
      />
      <path
        className="brand-slack-red"
        d="M10 12.25a1.5 1.5 0 1 1-1.5 1.5v-1.5H10Zm0-.75a1.5 1.5 0 1 1 0-3h3.75a1.5 1.5 0 1 1 0 3H10Z"
      />
    </svg>
  )
}

const BRAND_ICON_BY_KIND = {
  github: GitHubBrandIcon,
  gitlab: GitLabBrandIcon,
  'tanstack-source': TanStackSourceBrandIcon,
  bitbucket: BitbucketBrandIcon,
  jira: JiraBrandIcon,
  confluence: ConfluenceBrandIcon,
  linear: LinearBrandIcon,
  notion: NotionBrandIcon,
  figma: FigmaBrandIcon,
  slack: SlackBrandIcon,
} satisfies Record<
  WebsiteBrandIconKind,
  (props: { readonly className?: string }) => React.JSX.Element
>

export function WebsiteBrandIcon({
  kind,
  className,
}: {
  readonly kind: WebsiteBrandIconKind
  readonly className?: string
}) {
  const Icon = BRAND_ICON_BY_KIND[kind]
  return <Icon {...(className === undefined ? {} : { className })} />
}
