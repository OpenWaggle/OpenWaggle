import type { Element, Root } from 'hast'
import { CircleAlert, Info, MessageCircleWarning, OctagonAlert, Sparkle } from 'lucide-react'
import type { ComponentPropsWithoutRef } from 'react'
import type { ExtraProps } from 'react-markdown'
import { cn } from '@/shared/lib/cn'
import { namedGroups } from '@shared/utils/regex-named-groups'

/*
 * GitHub's alerts: a quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`
 * or `[!CAUTION]` is drawn as a callout of that kind, without the marker.
 */

const ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'] as const
type AlertKind = (typeof ALERT_KINDS)[number]

const ALERT_MARKER = /^\s*\[!(?<kind>note|tip|important|warning|caution)\][ \t]*(?:\r?\n|$)/iu

const ALERT_LOOK: Readonly<
  Record<AlertKind, { readonly label: string; readonly Icon: typeof Info; readonly tone: string }>
> = {
  note: { label: 'Note', Icon: Info, tone: 'border-info text-info-text' },
  tip: { label: 'Tip', Icon: Sparkle, tone: 'border-success text-success' },
  important: { label: 'Important', Icon: MessageCircleWarning, tone: 'border-review text-review' },
  warning: { label: 'Warning', Icon: CircleAlert, tone: 'border-warning text-warning' },
  caution: { label: 'Caution', Icon: OctagonAlert, tone: 'border-error text-error-text' },
}

function alertKindOf(value: unknown) {
  return ALERT_KINDS.find((kind) => kind === value) ?? null
}

function isBlank(node: Element['children'][number]) {
  return (
    (node.type === 'text' && node.value.trim().length === 0) ||
    (node.type === 'element' && node.tagName === 'br')
  )
}

/** Marks a quote that opens with an alert marker, and takes the marker out of its text. */
function markAlert(quote: Element) {
  const first = quote.children.find((child) => child.type === 'element')
  if (first?.type !== 'element' || first.tagName !== 'p') return
  const lead = first.children[0]
  if (lead?.type !== 'text') return
  const kind = namedGroups(ALERT_MARKER.exec(lead.value), ['kind'])?.kind?.toLowerCase()
  if (kind === undefined) return
  lead.value = lead.value.replace(ALERT_MARKER, '')
  while (first.children[0] !== undefined && isBlank(first.children[0])) first.children.shift()
  if (first.children.length === 0) quote.children.splice(quote.children.indexOf(first), 1)
  quote.properties.dataAlert = kind
}

function markAlerts(parent: Root | Element) {
  for (const child of parent.children) {
    if (child.type !== 'element') continue
    if (child.tagName === 'blockquote') markAlert(child)
    markAlerts(child)
  }
}

/** The rehype plugin; it runs after the sanitizer, so the mark it adds stays. */
export function rehypeGithubAlerts() {
  return (tree: Root) => markAlerts(tree)
}

/** Markdown's `blockquote`: a callout for a marked alert, a plain quote otherwise. */
export function MarkdownAlertQuote({
  node,
  children,
  ...quote
}: ComponentPropsWithoutRef<'blockquote'> & ExtraProps) {
  const kind = alertKindOf(node?.properties.dataAlert)
  if (kind === null) return <blockquote {...quote}>{children}</blockquote>
  const { label, Icon, tone } = ALERT_LOOK[kind]
  return (
    <div role="note" aria-label={label} className={cn('my-3 border-l-2 pl-3', tone)}>
      <p className="my-0 flex items-center gap-1.5 text-sm font-medium">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {label}
      </p>
      <div className="text-text-secondary">{children}</div>
    </div>
  )
}
