import type { UIMessage } from '@shared/types/chat-ui'
import { ChevronDown, ChevronUp, Maximize2, Minimize2, Waypoints } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { isUserMessageFullHeight, setUserMessageFullHeight } from '../lib/user-message-collapse'
import { UserMessageContent } from './UserMessageContent'
import { type ResolvedUserMessageOrigin, UserMessageOriginChip } from './UserMessageOriginChip'

type UserTextPart = Extract<UIMessage['parts'][number], { type: 'text' }>

function WaggleInvocationChip({ message }: { readonly message: UIMessage }) {
  const invocation = message.metadata?.waggleInvocation
  if (!invocation) return null

  return (
    <span className="mt-px inline-flex shrink-0 items-center gap-1.5 rounded-md border border-accent/30 bg-accent-fill/10 px-2 py-1 text-xs text-accent">
      <Waypoints className="size-3.5" />
      <span>{invocation.presetName}</span>
      {invocation.source === 'agent' ? (
        <span className="text-xs uppercase tracking-wide text-accent/60">agent</span>
      ) : null}
    </span>
  )
}

function CollapsibleHeaderBar({
  origin,
  previewText,
  expanded,
  fullHeight,
  onToggleExpanded,
  onToggleFullHeight,
}: {
  readonly origin: ResolvedUserMessageOrigin | null
  readonly previewText: string
  readonly expanded: boolean
  readonly fullHeight: boolean
  readonly onToggleExpanded: () => void
  readonly onToggleFullHeight: () => void
}) {
  if (!expanded) {
    return (
      <Button
        variant="unstyled"
        aria-expanded={false}
        data-user-message-collapse-toggle="true"
        onClick={onToggleExpanded}
        className={cn(
          'flex w-full min-w-0 items-center gap-2 py-2 pr-3 text-left transition-colors hover:bg-bg-active',
          origin ? 'pl-2' : 'pl-3.5',
        )}
      >
        {origin ? <UserMessageOriginChip origin={origin} /> : null}
        <span className="min-w-0 flex-1 truncate text-sm text-text-primary">{previewText}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      </Button>
    )
  }

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 border-b border-border-light bg-bg-tertiary py-1.5 pr-2',
        origin ? 'pl-2' : 'pl-3.5',
      )}
    >
      <Button
        variant="unstyled"
        aria-expanded={true}
        data-user-message-collapse-toggle="true"
        onClick={onToggleExpanded}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        {origin ? <UserMessageOriginChip origin={origin} /> : null}
        <span className="min-w-0 flex-1 truncate text-sm text-text-primary">{previewText}</span>
      </Button>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          radius="md"
          aria-label={fullHeight ? 'Fit to scroll box' : 'Expand full height'}
          aria-pressed={fullHeight}
          title={fullHeight ? 'Fit to scroll box' : 'Expand full height'}
          onClick={onToggleFullHeight}
        >
          {fullHeight ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          radius="md"
          aria-label="Collapse message"
          title="Collapse message"
          onClick={onToggleExpanded}
        >
          <ChevronUp className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}

export function InlineUserMessageBody({
  message,
  contentParts,
  origin,
}: {
  readonly message: UIMessage
  readonly contentParts: readonly UserTextPart[]
  readonly origin: ResolvedUserMessageOrigin | null
}) {
  if (message.metadata?.waggleInvocation) {
    return (
      <div className="flex min-w-0 flex-wrap items-start gap-2" data-waggle-invocation-line="true">
        {origin ? <UserMessageOriginChip origin={origin} /> : null}
        <WaggleInvocationChip message={message} />
        <UserMessageContent message={message} contentParts={contentParts} />
      </div>
    )
  }
  if (origin) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <UserMessageOriginChip origin={origin} />
        <UserMessageContent message={message} contentParts={contentParts} />
      </div>
    )
  }
  return <UserMessageContent message={message} contentParts={contentParts} />
}

export function CollapsibleUserMessageBody({
  message,
  contentParts,
  origin,
  previewText,
  hasAttachments,
  expanded,
  onToggleExpanded,
  children,
}: {
  readonly message: UIMessage
  readonly contentParts: readonly UserTextPart[]
  readonly origin: ResolvedUserMessageOrigin | null
  readonly previewText: string
  readonly hasAttachments: boolean
  readonly expanded: boolean
  readonly onToggleExpanded: () => void
  readonly children: ReactNode
}) {
  const messageStateKey = message.metadata?.sessionNodeId ?? message.id
  const [fullHeight, setFullHeight] = useState(() => isUserMessageFullHeight(messageStateKey))

  return (
    <div className="overflow-hidden rounded-2xl rounded-br-xs">
      {hasAttachments && !expanded ? (
        <div className="border-b border-border-light px-3.5 pt-2.5 pb-1">{children}</div>
      ) : null}
      <CollapsibleHeaderBar
        origin={origin}
        previewText={previewText}
        expanded={expanded}
        fullHeight={fullHeight}
        onToggleExpanded={onToggleExpanded}
        onToggleFullHeight={() => {
          setFullHeight((previous) => {
            const next = !previous
            setUserMessageFullHeight(messageStateKey, next)
            return next
          })
        }}
      />
      {expanded ? (
        <div
          className={cn('px-3.5 py-2.5', !fullHeight && 'max-h-80 overflow-y-auto')}
          data-user-message-scroll-body={fullHeight ? 'full' : 'bounded'}
        >
          {children}
          {message.metadata?.waggleInvocation ? (
            <div className="flex min-w-0 items-start gap-2" data-waggle-invocation-line="true">
              <WaggleInvocationChip message={message} />
              <UserMessageContent message={message} contentParts={contentParts} />
            </div>
          ) : (
            <UserMessageContent message={message} contentParts={contentParts} />
          )}
        </div>
      ) : null}
    </div>
  )
}
