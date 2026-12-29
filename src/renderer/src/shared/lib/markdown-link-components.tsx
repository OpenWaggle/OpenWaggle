import type { ComponentPropsWithoutRef } from 'react'
import type { Components, ExtraProps } from 'react-markdown'
import { isAllowedMarkdownUrl } from './markdown-safety'

/** GitHub/TanStack Source `/pull/12` or `/issues/12`, GitLab `/-/merge_requests/12` or `/-/issues/12`. */
const CHANGE_REQUEST_LINK =
  /^https?:\/\/[^/]+\/.+\/(?:pull|issues|-\/merge_requests|-\/issues)\/\d+(?:[/?#]|$)/u

export function SafeMarkdownLink({ href, children }: ComponentPropsWithoutRef<'a'>) {
  if (!href || !isAllowedMarkdownUrl(href)) {
    return <span>{children}</span>
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      // Marks a pull or merge request: the transcript previews it (`ChangeRequestLinkScope`).
      data-change-request-link={CHANGE_REQUEST_LINK.test(href) || undefined}
    >
      {children}
    </a>
  )
}

/** Chat Markdown images are projected through the Session-owned resource viewer, never fetched here. */
export function NonFetchingMarkdownImage({ alt }: ComponentPropsWithoutRef<'img'>) {
  return (
    <span className="text-text-tertiary" data-chat-markdown-image-placeholder="true">
      {alt ? `[Image: ${alt}]` : '[Image]'}
    </span>
  )
}

/**
 * A table wider than its column scrolls inside its own box, so the transcript never scrolls
 * sideways (a 420px pop-out, a narrow main window). The table keeps its own attributes, among
 * them the Markdown lines a Transcript quote cites.
 */
export function ScrollingMarkdownTable({
  node: _node,
  ...table
}: ComponentPropsWithoutRef<'table'> & ExtraProps) {
  return (
    <div className="markdown-table-scroll">
      <table {...table} />
    </div>
  )
}

export const safeMarkdownComponents: Components = {
  a: SafeMarkdownLink,
  table: ScrollingMarkdownTable,
}
