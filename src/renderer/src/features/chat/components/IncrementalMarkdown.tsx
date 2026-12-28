import type { Element } from 'hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import type { ReactNode } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import type { Components } from 'react-markdown'
import ReactMarkdown from 'react-markdown'
import {
  chatMarkdownUrlTransform,
  remarkChatFileLinks,
} from '@/features/chat/lib/chat-markdown-safety'
import { parseMarkdownToHast } from '@/features/chat/lib/markdown-hast'
import { remarkSessionLinks } from '@/features/chat/lib/remark-session-links'
import { remarkStreamingListTail } from '@/features/chat/lib/streaming-list-tail'
import {
  completedMarkdownBlocks,
  type StreamingMarkdownTail,
  splitStreamingMarkdown,
} from '@/features/chat/lib/streaming-markdown-blocks'
import { withReferenceDefinitions } from '@/features/chat/lib/streaming-markdown-definitions'
import { openFenceHast } from '@/features/chat/lib/open-fence-hast'
import {
  annotateSourceLines,
  codeBlockSourceProps,
  countLines,
  rehypeSourceLines,
  sourceLinesValue,
  sourceMapping,
} from '@/features/chat/lib/transcript-quote-source-lines'
import {
  NonFetchingMarkdownImage,
  ScrollingMarkdownTable,
} from '@/shared/lib/markdown-link-components'
import type { RehypePlugins } from '@/shared/lib/markdown-safety'
import { fencedCodeLanguage } from '@/shared/lib/syntax/markdown-components'
import { useChatDisplayMarkdown, useChatDisplayMarkdownFormatter } from './ChatDisplayPathContext'
import { ChatMarkdownCode } from './ChatMarkdownCode'
import { ChatFileLinkDisambiguationProvider, ChatMarkdownLink } from './ChatMarkdownLink'
import {
  SettledFencedCodeBlock,
  SettledMarkdownRunProvider,
  useChatRunShellCommand,
} from './ChatShellCommandContext'
import { CodeBlock } from './CodeBlock'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'

const REMARK_PLUGINS = [remarkGfmParse, remarkSessionLinks, remarkChatFileLinks]
/**
 * A streaming block may hold half a Session link; it is linked once the block completes. The
 * live tail parses a streaming list's finished items once (`remarkStreamingListTail`).
 */
const LIVE_TAIL_REMARK_PLUGINS = [remarkGfmParse, remarkStreamingListTail, remarkChatFileLinks]

interface IncrementalMarkdownProps {
  text: string
  isStreaming: boolean
  rehypePlugins: RehypePlugins
  /** Lightweight plugins for the streaming tail (e.g. sanitize-only, no Shiki). */
  tailRehypePlugins?: RehypePlugins
  /**
   * The 0-based line `text` starts at in its message part. Given, every rendered block names the
   * part lines it came from, so a Transcript quote can cite the agent's own Markdown.
   */
  sourceLine?: number
  /** Lets closed shell code fences in settled Markdown run in the Session terminal. */
  runnableShellCommands?: boolean
}

/** A fenced code block, carrying the Markdown lines it came from. */
function fencedCodeBlock(highlight: boolean) {
  return ({
    children,
    node,
  }: {
    children?: ReactNode
    // explicit undefined: react-markdown's ExtraProps types node as Element | undefined
    node?: Element | undefined
  }) => {
    const language = fencedCodeLanguage(children)
    return (
      <CodeBlock
        {...(language === undefined ? {} : { language })}
        {...codeBlockSourceProps(node)}
        highlight={highlight}
      >
        {children}
      </CodeBlock>
    )
  }
}

/**
 * Shared component overrides for both prefix and tail rendering. Both `a` and `code` destructure
 * `node` out so `passNode` never leaks `node="[object Object]"` onto the DOM.
 */
const markdownComponents: Components = {
  a: ChatMarkdownLink,
  code: ChatMarkdownCode,
  img: NonFetchingMarkdownImage,
  pre: fencedCodeBlock(true),
  table: ScrollingMarkdownTable,
}

const settledMarkdownComponents: Components = {
  ...markdownComponents,
  pre: SettledFencedCodeBlock,
}

/** The streaming tail's code is not highlighted: SyntaxBlock tokenizes it as it grows. */
const streamingTailMarkdownComponents: Components = {
  ...markdownComponents,
  pre: fencedCodeBlock(false),
}

/** A completed block: parsed once; tokens never re-render earlier blocks (ADR 0026). */
function StreamingMarkdownBlock({
  text,
  definitions,
  sourceLine,
}: {
  readonly text: string
  readonly definitions: string
  readonly sourceLine: number | null
}) {
  const withDefinitions = withReferenceDefinitions(text, definitions)
  const markdown = useChatDisplayMarkdown(withDefinitions)
  const tree = parseMarkdownToHast(markdown)
  if (sourceLine !== null) {
    annotateSourceLines(tree, sourceMapping(withDefinitions, text, sourceLine, false))
  }
  return (
    <>
      {toJsxRuntime(tree, { Fragment, jsx, jsxs, passNode: true, components: markdownComponents })}
    </>
  )
}

/** A fence still open at the end of the stream: its lines, unparsed and unhighlighted. */
function OpenFenceTail({
  language,
  code,
  sourceLines,
}: {
  readonly language: string | null
  readonly code: string
  readonly sourceLines: string | null
}) {
  return (
    <>
      {toJsxRuntime(openFenceHast(language, code, sourceLines), {
        Fragment,
        jsx,
        jsxs,
        passNode: true,
        components: streamingTailMarkdownComponents,
      })}
    </>
  )
}

function LiveTail({
  tail,
  definitions,
  rehypePlugins,
  sourceLine,
}: {
  readonly tail: StreamingMarkdownTail
  readonly definitions: string
  readonly rehypePlugins: RehypePlugins
  /** The part line the tail starts at, when its blocks name their lines. */
  readonly sourceLine: number | null
}) {
  const formatDisplayMarkdown = useChatDisplayMarkdownFormatter()
  if (tail.kind === 'open-fence') {
    const fenceLine = sourceLine === null ? null : sourceLine + tail.blankLinesBefore
    return (
      <OpenFenceTail
        language={tail.language}
        code={tail.code}
        sourceLines={
          fenceLine === null
            ? null
            : sourceLinesValue(fenceLine, fenceLine + countLines(tail.code) + 1)
        }
      />
    )
  }
  const withDefinitions = withReferenceDefinitions(tail.text, definitions)
  return (
    <ReactMarkdown
      remarkPlugins={LIVE_TAIL_REMARK_PLUGINS}
      rehypePlugins={
        sourceLine === null
          ? rehypePlugins
          : [
              ...rehypePlugins,
              [rehypeSourceLines, sourceMapping(withDefinitions, tail.text, sourceLine, true)],
            ]
      }
      urlTransform={chatMarkdownUrlTransform}
      components={streamingTailMarkdownComponents}
    >
      {formatDisplayMarkdown(withDefinitions)}
    </ReactMarkdown>
  )
}

/**
 * The completed blocks, from the text before the live tail. That text (and the definitions) only
 * changes when a block (or a definition line) completes, so a token re-renders none of them: the
 * element is the same while the prefix is. Mapped inline, every block's component ran again on
 * each token.
 */
function CompletedBlocks({
  prefix,
  definitions,
  sourceLine,
}: {
  readonly prefix: string
  readonly definitions: string
  readonly sourceLine: number | null
}) {
  return completedBlocksWithLines(prefix, sourceLine).map(({ block, line }) => (
    <StreamingMarkdownBlock
      key={block.start}
      text={block.text}
      definitions={definitions}
      sourceLine={line}
    />
  ))
}

/** Each completed block with the part line it starts at, when blocks name their lines. */
function completedBlocksWithLines(prefix: string, sourceLine: number | null) {
  let line = sourceLine
  let lineCountedTo = 0
  return completedMarkdownBlocks(prefix).map((block) => {
    if (line !== null) {
      line += countLines(prefix.slice(lineCountedTo, block.start))
      lineCountedTo = block.start
    }
    return { block, line }
  })
}

/**
 * Markdown that may still be streaming (B9). While it streams, completed blocks render once each
 * and only the tail is parsed per token; a fence still open is not parsed at all. Settled text
 * renders as one document.
 */
export function IncrementalMarkdown({
  text,
  isStreaming,
  rehypePlugins,
  tailRehypePlugins,
  sourceLine,
  runnableShellCommands = false,
}: IncrementalMarkdownProps) {
  const formatDisplayMarkdown = useChatDisplayMarkdownFormatter()
  const onRunShellCommand = useChatRunShellCommand()

  if (!isStreaming) {
    const formatted = formatDisplayMarkdown(text)
    const canRunCommands = runnableShellCommands && onRunShellCommand !== null
    const document = (
      <ChatFileLinkDisambiguationProvider text={formatted}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={
            sourceLine === undefined
              ? rehypePlugins
              : [
                  ...rehypePlugins,
                  [rehypeSourceLines, sourceMapping(text, text, sourceLine, false)],
                ]
          }
          urlTransform={chatMarkdownUrlTransform}
          components={canRunCommands ? settledMarkdownComponents : markdownComponents}
        >
          {formatted}
        </ReactMarkdown>
      </ChatFileLinkDisambiguationProvider>
    )
    return canRunCommands ? (
      <SettledMarkdownRunProvider markdown={formatted}>{document}</SettledMarkdownRunProvider>
    ) : (
      document
    )
  }

  const { tail, definitions } = splitStreamingMarkdown(text)
  const prefix = tail ? text.slice(0, tail.start) : text
  return (
    <ChatFileLinkDisambiguationProvider text={text}>
      <CompletedBlocks prefix={prefix} definitions={definitions} sourceLine={sourceLine ?? null} />
      {tail ? (
        <LiveTail
          key={`tail-${String(tail.start)}`}
          tail={tail}
          definitions={definitions}
          rehypePlugins={tailRehypePlugins ?? rehypePlugins}
          sourceLine={tailSourceLine(prefix, sourceLine)}
        />
      ) : null}
    </ChatFileLinkDisambiguationProvider>
  )
}

/** The part line the live tail starts at, after the completed blocks in `prefix`. */
function tailSourceLine(prefix: string, sourceLine: number | undefined) {
  return sourceLine === undefined ? null : sourceLine + countLines(prefix)
}
