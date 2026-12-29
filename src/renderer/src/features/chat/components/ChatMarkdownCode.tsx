import { formatFileLinkTooltip } from '@shared/utils/markdown-file-link-labels'
import { parseInlineCodeFilePath } from '@shared/utils/markdown-file-links'
import { type ComponentPropsWithoutRef, type MouseEvent, useContext } from 'react'
import type { ExtraProps } from 'react-markdown'
import { cn } from '@/shared/lib/cn'
import { FileTypeIcon } from '@/shared/ui/icons/FileTypeIcon'
import {
  useChatDisplayText,
  useChatOpenWorkspaceFile,
  useChatWorkspaceRelativePath,
  useWorkspaceFileLinkPrefetch,
} from './ChatDisplayPathContext'
import { InsideMarkdownLinkContext } from './ChatMarkdownLink'

const MIDDLE_MOUSE_BUTTON = 1
const CODE_POINT_SLICE_LENGTH = 2

function preventMiddleClick(event: MouseEvent<HTMLElement>) {
  if (event.button === MIDDLE_MOUSE_BUTTON) event.preventDefault()
}

function leadingCodePointLength(text: string) {
  return Array.from(text.slice(0, CODE_POINT_SLICE_LENGTH))[0]?.length ?? 0
}

/**
 * Conversation inline code renderer: enriches inline code spans that name a file path
 * (e.g. `` `scripts/pr/ready.ts:42` ``) with the file's colored type icon and opens workspace files
 * on click, while preserving the exact `<code>` element and text content.
 */
export function ChatMarkdownCode({
  node: _node,
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<'code'> & ExtraProps) {
  const insideLink = useContext(InsideMarkdownLinkContext)
  const parsed =
    !insideLink && !className && typeof children === 'string'
      ? parseInlineCodeFilePath(children)
      : null
  const displayPath = useChatDisplayText(parsed?.path ?? '')
  const relativePath = useChatWorkspaceRelativePath(parsed?.path ?? '')
  const openWorkspaceFile = useChatOpenWorkspaceFile()
  const prefetchHandlers = useWorkspaceFileLinkPrefetch(
    openWorkspaceFile !== null ? relativePath : null,
  )

  if (parsed === null) {
    return (
      <code {...props} className={className}>
        {children}
      </code>
    )
  }

  const tooltip = formatFileLinkTooltip(parsed, displayPath)
  const rawCode = typeof children === 'string' ? children : ''
  const leadingLength = leadingCodePointLength(rawCode)
  const codeElement = (
    <code
      {...props}
      className={cn('chat-inline-file-code', className)}
      title={tooltip}
      data-file-code={parsed.path}
    >
      <span className="whitespace-nowrap">
        <span className="markdown-link-icon-file" aria-hidden="true" data-copy-skip="">
          <FileTypeIcon
            path={parsed.path}
            kind={parsed.isDirectory ? 'directory' : 'file'}
            className="markdown-link-icon"
          />
        </span>
        {rawCode.slice(0, leadingLength)}
      </span>
      {rawCode.slice(leadingLength)}
    </code>
  )

  if (relativePath === null || openWorkspaceFile === null) {
    return codeElement
  }

  return (
    <a
      href={parsed.path}
      title={tooltip}
      className="chat-file-code-link"
      onPointerEnter={prefetchHandlers.onPointerEnter}
      onPointerLeave={prefetchHandlers.onPointerLeave}
      onPointerDown={prefetchHandlers.onPointerDown}
      onFocus={prefetchHandlers.onFocus}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        openWorkspaceFile(relativePath, parsed.line ?? null)
      }}
      onAuxClick={preventMiddleClick}
    >
      {codeElement}
    </a>
  )
}
