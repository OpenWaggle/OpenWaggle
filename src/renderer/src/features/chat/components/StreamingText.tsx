import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReference } from '@shared/types/inline-visualization'
import {
  findNextVisualizationReferenceMatch,
  withholdUnresolvedVisualizationSuffix,
} from '@shared/utils/inline-visualization'
import type { ReactNode } from 'react'
import rehypeSanitize from 'rehype-sanitize'
import { cn } from '@/shared/lib/cn'
import { type RehypePlugins } from '@/shared/lib/markdown-safety'
import { chatMarkdownSanitizeSchema } from '../lib/chat-markdown-safety'
import {
  QUOTABLE_PART_ATTRIBUTE,
  type RegisteredQuotablePart,
  registerQuotablePart,
  type TranscriptQuotablePart,
} from '../lib/transcript-quote-parts'
import { countLines } from '../lib/transcript-quote-source-lines'
import { IncrementalMarkdown } from './IncrementalMarkdown'
import { InlineVisualizationSlot } from './InlineVisualizationSlot'

/** Sanitize plugin tuple — never changes, hoisted to module scope. */
const SANITIZE_PLUGIN_TUPLE: RehypePlugins[number] = [rehypeSanitize, chatMarkdownSanitizeSchema]

/** Tail parsing stays lightweight; fenced code delegates incremental tokenization to SyntaxBlock. */
const TAIL_STREAMING_PLUGINS: RehypePlugins = [SANITIZE_PLUGIN_TUPLE]
const MARKDOWN_PLUGINS: RehypePlugins = [SANITIZE_PLUGIN_TUPLE]

interface StreamingTextProps {
  text: string
  isStreaming?: boolean
  className?: string
  visualizationSessionId?: SessionId | null
  visualizationInteractionSessionId?: SessionId | null
  /** Makes the text quotable: a selection in it can become a Transcript quote. */
  quote?: TranscriptQuotablePart
  /** Lets closed shell code fences in settled Markdown run in the Session terminal. */
  runnableShellCommands?: boolean
}

type StreamingContentSegment =
  | { readonly type: 'markdown'; readonly text: string; readonly sourceOffset: number }
  | {
      readonly type: 'visualization'
      readonly reference: InlineVisualizationReference
      readonly sourceOffset: number
    }

function splitStreamingContent(text: string, isStreaming: boolean) {
  const visibleText = isStreaming ? withholdUnresolvedVisualizationSuffix(text) : text
  const segments: StreamingContentSegment[] = []
  let scanFrom = 0
  let markdownStart = 0

  while (scanFrom < visibleText.length) {
    const match = findNextVisualizationReferenceMatch(visibleText, scanFrom)
    if (!match) break

    if (match.kind === 'unterminated') {
      if (isStreaming) {
        if (match.start > markdownStart) {
          segments.push({
            type: 'markdown',
            text: visibleText.slice(markdownStart, match.start),
            sourceOffset: markdownStart,
          })
        }
        markdownStart = visibleText.length
      }
      break
    }

    if (match.start > markdownStart) {
      segments.push({
        type: 'markdown',
        text: visibleText.slice(markdownStart, match.start),
        sourceOffset: markdownStart,
      })
    }
    segments.push({ type: 'visualization', reference: match.reference, sourceOffset: match.start })
    scanFrom = match.end
    markdownStart = scanFrom
  }

  if (markdownStart < visibleText.length) {
    segments.push({
      type: 'markdown',
      text: visibleText.slice(markdownStart),
      sourceOffset: markdownStart,
    })
  }

  const segment: StreamingContentSegment[] =
    segments.length > 0
      ? segments
      : visibleText.length > 0
        ? [{ type: 'markdown', text: visibleText, sourceOffset: 0 }]
        : []
  return segment
}

/**
 * The part's segments in the element a Transcript quote finds it by. A plain function, not a
 * component: as one, it made the React Compiler memoize all of StreamingText, which it leaves
 * alone while StreamingText itself holds no JSX.
 */
function quotablePart(rendered: ReactNode, part: RegisteredQuotablePart) {
  return (
    // `contents` keeps the segments laid out as the message's own children.
    <div
      className="contents"
      {...{ [QUOTABLE_PART_ATTRIBUTE]: '' }}
      ref={(element) => (element === null ? undefined : registerQuotablePart(element, part))}
    >
      {rendered}
    </div>
  )
}

export function StreamingText({
  text,
  isStreaming = false,
  className,
  visualizationSessionId,
  visualizationInteractionSessionId,
  quote,
  runnableShellCommands = false,
}: StreamingTextProps) {
  if (!text) return null

  const segments = visualizationSessionId
    ? splitStreamingContent(text, isStreaming)
    : [{ type: 'markdown' as const, text, sourceOffset: 0 }]

  const rendered = segments.map((segment) => {
    if (segment.type === 'visualization') {
      if (!visualizationSessionId) return null
      return (
        <InlineVisualizationSlot
          key={`visualization-${String(segment.sourceOffset)}`}
          sessionId={visualizationSessionId}
          interactionSessionId={visualizationInteractionSessionId ?? null}
          reference={segment.reference}
        />
      )
    }
    if (!segment.text) return null
    return (
      <div key={`markdown-${String(segment.sourceOffset)}`} className={cn('prose', className)}>
        <IncrementalMarkdown
          text={segment.text}
          isStreaming={isStreaming}
          rehypePlugins={MARKDOWN_PLUGINS}
          {...(isStreaming ? { tailRehypePlugins: TAIL_STREAMING_PLUGINS } : {})}
          {...(quote === undefined
            ? {}
            : { sourceLine: countLines(text.slice(0, segment.sourceOffset)) })}
          {...(runnableShellCommands ? { runnableShellCommands: true } : {})}
        />
      </div>
    )
  })
  return quote === undefined
    ? rendered
    : quotablePart(rendered, { ...quote, text, streaming: isStreaming })
}
