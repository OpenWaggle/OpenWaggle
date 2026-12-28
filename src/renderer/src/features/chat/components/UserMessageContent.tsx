import type { UIMessage } from '@shared/types/chat-ui'
import { ChevronDown, ChevronUp } from 'lucide-react'
import {
  Children,
  cloneElement,
  isValidElement,
  lazy,
  type ReactNode,
  Suspense,
  useState,
} from 'react'
import type { Components } from 'react-markdown'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import { useUserMessageProseFold } from '@/features/chat/hooks/useUserMessageProseFold'
import {
  chatMarkdownRehypePlugins,
  chatMarkdownUrlTransform,
  remarkChatFileLinks,
} from '@/features/chat/lib/chat-markdown-safety'
import { remarkSessionLinks } from '@/features/chat/lib/remark-session-links'
import { USER_MESSAGE_PREVIEW_HOST } from '@/features/chat/lib/user-message-preview-host'
import { cn } from '@/shared/lib/cn'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { Button } from '@/shared/ui/Button'
import { useChatDisplayTextFormatter } from './ChatDisplayPathContext'
import { ChatMarkdownCode } from './ChatMarkdownCode'
import { ChatFileLinkDisambiguationProvider, ChatMarkdownLink } from './ChatMarkdownLink'
import { renderTextWithMentions } from './MentionText'
import { loadUserMessagePreviewChunk } from './user-message-preview-chunk-loader'

const MIN_JSON_CONTAINER_CHARS = 2

const LazyUserMessageJsonPart = lazy(() =>
  loadUserMessagePreviewChunk().then((module) => ({ default: module.UserMessageJsonPart })),
)

function mightEndWithJsonContainer(text: string) {
  const trimmed = text.trim()
  if (trimmed.length < MIN_JSON_CONTAINER_CHARS) return false
  const lastChar = trimmed.at(-1)
  return lastChar === '}' || lastChar === ']'
}

/**
 * People write prompts as typed text, not strict CommonMark: a single newline they type or paste
 * is meant as a line break. `remark-breaks` keeps those lines instead of folding them into one
 * paragraph, while Markdown (lists, headings, fences, tables) still renders.
 */
const USER_REMARK_PLUGINS = [remarkGfmParse, remarkBreaks, remarkSessionLinks, remarkChatFileLinks]

/**
 * Recursively walks ReactNode children, replacing string nodes with
 * composer-reference-chip-enriched fragments. Skips recursion into <a> and
 * <code> elements to avoid chipifying link text or code content.
 *
 * Uses Children.map/cloneElement because ReactMarkdown children are opaque
 * ReactNode trees. If React deprecates these APIs, migrate
 * to a custom remark plugin instead.
 */
function processChildrenForComposerReferences(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      const parts = renderTextWithMentions(child)
      return parts.length > 0 ? parts : child
    }

    if (isValidElement<{ children?: ReactNode }>(child) && child.props.children !== undefined) {
      // Don't recurse into links or code — @mentions there should stay plain
      if (
        (typeof child.type === 'string' && (child.type === 'a' || child.type === 'code')) ||
        child.type === ChatMarkdownLink ||
        child.type === ChatMarkdownCode
      ) {
        return child
      }
      return cloneElement(child, {}, processChildrenForComposerReferences(child.props.children))
    }

    return child
  })
}

function UserMarkdownParagraph({ children }: { readonly children?: ReactNode }) {
  return <p>{processChildrenForComposerReferences(children)}</p>
}

function UserMarkdownListItem({ children }: { readonly children?: ReactNode }) {
  return <li>{processChildrenForComposerReferences(children)}</li>
}

const userMarkdownComponents: Components = createSyntaxMarkdownComponents({
  a: ChatMarkdownLink,
  code: ChatMarkdownCode,
  p: UserMarkdownParagraph,
  li: UserMarkdownListItem,
  img: NonFetchingMarkdownImage,
})

function UserMarkdownBlock({ text }: { readonly text: string }) {
  return (
    <ChatFileLinkDisambiguationProvider text={text}>
      <ReactMarkdown
        remarkPlugins={USER_REMARK_PLUGINS}
        rehypePlugins={chatMarkdownRehypePlugins}
        urlTransform={chatMarkdownUrlTransform}
        components={userMarkdownComponents}
      >
        {text}
      </ReactMarkdown>
    </ChatFileLinkDisambiguationProvider>
  )
}

function FoldableUserProse({
  children,
  className,
}: {
  readonly children: ReactNode
  readonly className?: string
}) {
  const { contentRef, canFold } = useUserMessageProseFold()
  const [expanded, setExpanded] = useState(false)
  const folded = canFold && !expanded

  return (
    <div className="min-w-0">
      <div className={cn('relative', folded && 'max-h-44 overflow-hidden')}>
        <div ref={contentRef} className={className}>
          {children}
        </div>
        {folded ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-bg-hover to-transparent"
          />
        ) : null}
      </div>
      {canFold ? (
        <div className="mt-1.5 flex justify-end">
          <Button
            variant="ghost"
            size="none"
            radius="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((previous) => !previous)}
            className="px-1.5 py-0.5 text-2xs text-text-tertiary hover:text-text-primary"
          >
            {expanded ? (
              <>
                <ChevronUp className="size-3" />
                <span>Show less</span>
              </>
            ) : (
              <>
                <ChevronDown className="size-3" />
                <span>Show more</span>
              </>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function UserMessagePartContent({
  content,
  proseClassName,
}: {
  readonly content: string
  readonly proseClassName: string
}) {
  const formatDisplayText = useChatDisplayTextFormatter()
  const renderProse = (text: string) => (
    <FoldableUserProse className={proseClassName}>
      <UserMarkdownBlock text={formatDisplayText(text)} />
    </FoldableUserProse>
  )

  if (!mightEndWithJsonContainer(content)) {
    return renderProse(content)
  }

  return (
    <Suspense fallback={renderProse(content)}>
      <LazyUserMessageJsonPart
        content={content}
        host={USER_MESSAGE_PREVIEW_HOST}
        renderProse={renderProse}
      />
    </Suspense>
  )
}

export function UserMessageContent({
  message,
  contentParts,
}: {
  readonly message: UIMessage
  readonly contentParts: readonly Extract<UIMessage['parts'][number], { type: 'text' }>[]
}) {
  if (contentParts.length === 0) return null
  const proseClassName = cn(
    'prose prose-user min-w-0 flex-1 max-w-none break-words [overflow-wrap:anywhere]',
    message.metadata?.steerDelivery !== undefined && 'text-text-secondary',
  )
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {contentParts.map((part) => (
        <UserMessagePartContent
          key={`${message.id}-text-${part.content}`}
          content={part.content}
          proseClassName={proseClassName}
        />
      ))}
    </div>
  )
}
