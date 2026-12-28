import { resolveExternalWebLinkHost } from '@shared/utils/favicon'
import {
  buildFileLinkParentSuffixByPath,
  formatFileLinkLabel,
  formatFileLinkTooltip,
  isMarkdownFileLinkLabel,
} from '@shared/utils/markdown-file-link-labels'
import { type ParsedFileLink, parseMarkdownFileLink } from '@shared/utils/markdown-file-links'
import { parseSessionLink } from '@shared/utils/session-link'
import { Mail, MessageSquare, Phone } from 'lucide-react'
import {
  Children,
  type ComponentPropsWithoutRef,
  createContext,
  isValidElement,
  type MouseEvent,
  type ReactNode,
  useContext,
} from 'react'
import type { ExtraProps } from 'react-markdown'
import { cn } from '@/shared/lib/cn'
import { FileTypeIcon } from '@/shared/ui/icons/FileTypeIcon'
import { WebsiteFavicon } from '@/shared/ui/icons/WebsiteFavicon'
import { isAllowedChatMarkdownUrl } from '../lib/chat-markdown-safety'
import { extractMarkdownFileLinkPaths } from '../lib/markdown-hast'
import {
  useChatDisplayPath,
  useChatDisplayPathFormatter,
  useChatOpenWorkspaceFile,
  useChatWorkspaceRelativePath,
} from './ChatDisplayPathContext'

/** GitHub's and TanStack Source's `/pull/12`, GitLab's `/-/merge_requests/12`. */
const CHANGE_REQUEST_LINK = /^https?:\/\/[^/]+\/.+\/(?:pull|-\/merge_requests)\/\d+(?:[/?#]|$)/u
const PROTOCOL_PREFIX_PATTERN = /^(?:https?:\/\/)/iu
const LONG_WORD_BREAK_MIN_LENGTH = 16
const MAX_DISAMBIGUATION_CACHE_ENTRIES = 64
const MIN_DISAMBIGUATION_PATHS = 2
const MIDDLE_MOUSE_BUTTON = 1
const CODE_POINT_SLICE_LENGTH = 2

const EMPTY_PARENT_SUFFIX_MAP: ReadonlyMap<string, string> = new Map()
const disambiguationCache = new Map<string, ReadonlyMap<string, string>>()

export const InsideMarkdownLinkContext = createContext(false)
const ChatFileLinkDisambiguationContext =
  createContext<ReadonlyMap<string, string>>(EMPTY_PARENT_SUFFIX_MAP)

function cachedParentSuffixMap(paths: readonly string[]) {
  if (paths.length < MIN_DISAMBIGUATION_PATHS) return EMPTY_PARENT_SUFFIX_MAP
  const key = paths.join('\u0000')
  const cached = disambiguationCache.get(key)
  if (cached !== undefined) return cached
  const map = buildFileLinkParentSuffixByPath(paths)
  const resolved = map.size === 0 ? EMPTY_PARENT_SUFFIX_MAP : map
  if (disambiguationCache.size >= MAX_DISAMBIGUATION_CACHE_ENTRIES) {
    disambiguationCache.clear()
  }
  disambiguationCache.set(key, resolved)
  return resolved
}

export function ChatFileLinkDisambiguationProvider({
  text,
  children,
}: {
  readonly text: string
  readonly children: ReactNode
}) {
  const formatPath = useChatDisplayPathFormatter()
  const paths = extractMarkdownFileLinkPaths(text).map(formatPath)
  const parentSuffixByPath = cachedParentSuffixMap(paths)
  return (
    <ChatFileLinkDisambiguationContext value={parentSuffixByPath}>
      {children}
    </ChatFileLinkDisambiguationContext>
  )
}

function extractPlainText(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (!node) return ''
  if (Array.isArray(node)) return node.map(extractPlainText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children)
  }
  return ''
}

function leadingTextLength(text: string) {
  const protocol = PROTOCOL_PREFIX_PATTERN.exec(text)?.[0]
  if (protocol) return protocol.length
  // Keep a whole Unicode code point together so surrogate pairs are never split.
  return Array.from(text.slice(0, CODE_POINT_SLICE_LENGTH))[0]?.length ?? 0
}

function breakableLinkText(text: string) {
  return Array.from(text.matchAll(/\s+|\S+/gu), (match) => {
    const word = match[0]
    if (word.length <= LONG_WORD_BREAK_MIN_LENGTH) return word
    return (
      <span key={match.index} className="[overflow-wrap:anywhere]">
        {word}
      </span>
    )
  })
}

function InlineIconLinkContent({
  icon,
  iconWrapperClassName,
  breakLongWords = false,
  children,
}: {
  readonly icon: ReactNode
  readonly iconWrapperClassName: string
  readonly breakLongWords?: boolean
  readonly children: ReactNode
}) {
  const iconBadge = (
    <span className={iconWrapperClassName} aria-hidden="true" data-copy-skip="">
      {icon}
    </span>
  )
  const childNodes = Children.toArray(children)
  const firstChild = childNodes[0]

  if (typeof firstChild === 'string' && firstChild.length > 0) {
    const leadingLength = leadingTextLength(firstChild)
    const rest = firstChild.slice(leadingLength)
    return (
      <>
        <span className="whitespace-nowrap">
          {iconBadge}
          {firstChild.slice(0, leadingLength)}
        </span>
        {breakLongWords ? breakableLinkText(rest) : rest}
        {childNodes.slice(1)}
      </>
    )
  }

  return (
    <>
      <span className="whitespace-nowrap">
        {iconBadge}
        {firstChild}
      </span>
      {childNodes.slice(1)}
    </>
  )
}

function preventMiddleClick(event: MouseEvent<HTMLElement>) {
  // Middle-clicking a file link would otherwise let Chromium navigate to the file href.
  if (event.button === MIDDLE_MOUSE_BUTTON) event.preventDefault()
}

function ChatFileLink({
  href,
  file,
  children,
}: {
  readonly href: string
  readonly file: ParsedFileLink
  readonly children: ReactNode
}) {
  const parentSuffixByPath = useContext(ChatFileLinkDisambiguationContext)
  const displayPath = useChatDisplayPath(file.path)
  const relativePath = useChatWorkspaceRelativePath(file.path)
  const openWorkspaceFile = useChatOpenWorkspaceFile()
  const plainLabel = extractPlainText(children)
  const labelledWithFile = plainLabel.length === 0 || isMarkdownFileLinkLabel(plainLabel, file)
  const label = labelledWithFile
    ? formatFileLinkLabel({ ...file, path: displayPath }, parentSuffixByPath)
    : children
  const tooltip = formatFileLinkTooltip(file, displayPath)
  const canOpen = relativePath !== null && openWorkspaceFile !== null

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (relativePath !== null && openWorkspaceFile !== null) {
      openWorkspaceFile(relativePath, file.line ?? null)
    }
  }

  return (
    <InsideMarkdownLinkContext value>
      <a
        href={href}
        title={tooltip}
        data-file-link={file.path}
        className={cn('chat-file-link', !canOpen && 'cursor-default')}
        onClick={handleClick}
        onAuxClick={preventMiddleClick}
      >
        <InlineIconLinkContent
          icon={
            <FileTypeIcon
              path={file.path}
              kind={file.isDirectory ? 'directory' : 'file'}
              className="markdown-link-icon"
            />
          }
          iconWrapperClassName="markdown-link-icon-file"
        >
          {label}
        </InlineIconLinkContent>
      </a>
    </InsideMarkdownLinkContext>
  )
}

/**
 * Conversation Markdown link renderer with T3 Code parity:
 * - File links show their colored file-type icon, basename disambiguation, and open in Files.
 * - External web links show known source-control brand marks, website favicons, or Globe fallback.
 * - Session links show a conversation icon; mailto/tel links show Mail/Phone icons.
 */
export function ChatMarkdownLink({
  node: _node,
  href,
  children,
}: ComponentPropsWithoutRef<'a'> & ExtraProps) {
  if (!href || !isAllowedChatMarkdownUrl(href)) {
    return <span>{children}</span>
  }

  if (parseSessionLink(href) !== null) {
    return (
      <InsideMarkdownLinkContext value>
        <a href={href} target="_blank" rel="noopener noreferrer nofollow">
          <InlineIconLinkContent
            icon={<MessageSquare className="markdown-link-icon" aria-hidden="true" />}
            iconWrapperClassName="markdown-link-icon-web"
          >
            {children}
          </InlineIconLinkContent>
        </a>
      </InsideMarkdownLinkContext>
    )
  }

  const webHost = resolveExternalWebLinkHost(href)
  if (webHost !== null) {
    const hasText = extractPlainText(children).trim().length > 0
    return (
      <InsideMarkdownLinkContext value>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          // Marks a pull or merge request: the transcript previews it (`ChangeRequestLinkScope`).
          data-change-request-link={CHANGE_REQUEST_LINK.test(href) || undefined}
        >
          {hasText ? (
            <InlineIconLinkContent
              icon={<WebsiteFavicon host={webHost} />}
              iconWrapperClassName="markdown-link-icon-web"
              breakLongWords
            >
              {children}
            </InlineIconLinkContent>
          ) : (
            children
          )}
        </a>
      </InsideMarkdownLinkContext>
    )
  }

  const fileLink = parseMarkdownFileLink(href)
  if (fileLink !== null) {
    return (
      <ChatFileLink href={href} file={fileLink}>
        {children}
      </ChatFileLink>
    )
  }

  const lowerHref = href.toLowerCase()
  const schemeIcon = lowerHref.startsWith('mailto:') ? (
    <Mail className="markdown-link-icon" aria-hidden="true" />
  ) : lowerHref.startsWith('tel:') ? (
    <Phone className="markdown-link-icon" aria-hidden="true" />
  ) : null

  return (
    <InsideMarkdownLinkContext value>
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {schemeIcon ? (
          <InlineIconLinkContent icon={schemeIcon} iconWrapperClassName="markdown-link-icon-web">
            {children}
          </InlineIconLinkContent>
        ) : (
          children
        )}
      </a>
    </InsideMarkdownLinkContext>
  )
}
