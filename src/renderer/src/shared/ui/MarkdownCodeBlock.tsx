import { Check, Copy, Play } from 'lucide-react'
import type { ReactNode } from 'react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { isReactElementWithProps } from '@/shared/lib/react-element-guard'
import { extractRunnableShellCommand } from '@/shared/lib/runnable-shell-command'
import { Button } from './Button'
import { PlainTextBlock } from './PlainTextBlock'
import { SyntaxBlock } from './SyntaxBlock'

const COPY_FEEDBACK_MS = 2_000
const RUN_FEEDBACK_MS = 1_500
const MERMAID_LANGUAGE = 'mermaid'
const HEADER_ACTION_CLASS =
  'flex items-center gap-1 text-sm text-text-muted transition-colors hover:text-text-secondary'

/** A failed load of the diagram code leaves every Mermaid block as its source. */
function MermaidSource({
  sourceView,
}: {
  readonly source: string
  readonly sourceView: ReactNode
}) {
  return <>{sourceView}</>
}

// The diagram code loads with the first settled Mermaid block, not with the chat surface.
const LazyMermaidDiagram = lazy(() =>
  import('./MermaidDiagram')
    .then(({ MermaidDiagram }) => ({ default: MermaidDiagram }))
    .catch(() => ({ default: MermaidSource })),
)

function textContent(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (!node) return ''
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (isReactElementWithProps<{ children?: ReactNode }>(node)) {
    return textContent(node.props.children)
  }
  return ''
}

function useTransientFeedback(durationMs: number) {
  const [active, setActive] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  function trigger() {
    setActive(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setActive(false)
    }, durationMs)
  }

  return { active, trigger }
}

function CodeBlockHeader({
  language,
  source,
  runnableCommand,
  onRunCommand,
}: {
  readonly language: string | undefined
  readonly source: string
  readonly runnableCommand: string | null
  readonly onRunCommand: ((command: string) => boolean) | undefined
}) {
  const copyFeedback = useTransientFeedback(COPY_FEEDBACK_MS)
  const runFeedback = useTransientFeedback(RUN_FEEDBACK_MS)

  function handleCopy() {
    api.copyToClipboard(source)
    copyFeedback.trigger()
  }

  function handleRun() {
    if (runnableCommand === null || onRunCommand === undefined) return
    if (onRunCommand(runnableCommand)) runFeedback.trigger()
  }

  return (
    <div
      className="flex items-center justify-between border-b border-border px-3 py-1.5"
      data-copy-skip=""
    >
      <span className="font-mono text-xs text-text-muted">{language ?? 'text'}</span>
      <div className="flex items-center gap-3">
        {runnableCommand !== null && onRunCommand !== undefined ? (
          <Button
            variant="unstyled"
            type="button"
            onClick={handleRun}
            title="Run in terminal"
            aria-label="Run in terminal"
            className={HEADER_ACTION_CLASS}
          >
            {runFeedback.active ? <Check className="size-3" /> : <Play className="size-3" />}
            {runFeedback.active ? 'Sent' : 'Run'}
          </Button>
        ) : null}
        <Button
          variant="unstyled"
          type="button"
          onClick={handleCopy}
          className={HEADER_ACTION_CLASS}
        >
          {copyFeedback.active ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copyFeedback.active ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  )
}

export function MarkdownCodeBlock({
  children,
  language,
  className,
  highlight = true,
  theme,
  sourceLines,
  sourceLive = false,
  onRunCommand,
}: {
  readonly children: ReactNode
  readonly language?: string
  readonly className?: string
  readonly highlight?: boolean
  readonly theme?: string
  /** The Markdown lines the block came from, for a transcript quote (`data-source-lines`). */
  readonly sourceLines?: string
  /** The block is still streaming (`data-source-live`). */
  readonly sourceLive?: boolean
  /** Runs a validated shell command in the Session terminal; returns true when queued. */
  readonly onRunCommand?: (command: string) => boolean
}) {
  const rawCode = textContent(children)
  const source = rawCode.replace(/\n$/, '')
  const runnableCommand =
    onRunCommand === undefined ? null : extractRunnableShellCommand(language, rawCode)

  const sourceView = highlight ? (
    <SyntaxBlock
      key="complete"
      source={source}
      language={language ?? 'text'}
      {...(theme === undefined ? {} : { theme })}
      ariaLabel={`${language ?? 'Plain text'} source`}
      className="bg-transparent text-sm leading-relaxed"
    />
  ) : (
    <PlainTextBlock
      reason="performance"
      ariaLabel={`${language ?? 'Plain text'} streaming source`}
      className="syntax-typography rounded-none bg-transparent p-3 text-sm leading-relaxed"
    >
      {source}
    </PlainTextBlock>
  )

  return (
    <div
      className={cn(
        'markdown-code-block group relative rounded-lg border border-border bg-bg-secondary/60',
        className,
      )}
      data-source-lines={sourceLines}
      data-source-live={sourceLive ? 'true' : undefined}
    >
      {/* The language and action buttons are chrome: a copied selection leaves them out. */}
      <CodeBlockHeader
        language={language}
        source={source}
        runnableCommand={runnableCommand}
        onRunCommand={onRunCommand}
      />
      {/* A Mermaid block is drawn once it is complete; while it streams it stays text. */}
      {highlight && language?.toLowerCase() === MERMAID_LANGUAGE ? (
        <Suspense fallback={sourceView}>
          <LazyMermaidDiagram source={source} sourceView={sourceView} />
        </Suspense>
      ) : (
        sourceView
      )}
    </div>
  )
}
