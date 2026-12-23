import type { ReactNode } from 'react'
import { Suspense, use, useDeferredValue, useState } from 'react'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { drawMermaid, mermaidDiagramKind, mermaidDrawPolicy } from '@/shared/lib/mermaid-diagram'
import { Button } from './Button'

/** A diagram may shrink to the column down to this share of its size, then it scrolls. */
const MIN_DIAGRAM_SCALE = 0.7

function NotDrawn({
  reason,
  action,
  sourceView,
}: {
  readonly reason: string
  readonly action?: ReactNode
  readonly sourceView: ReactNode
}) {
  return (
    <>
      <div
        className="flex flex-wrap items-center gap-2 px-3 pt-2 text-xs text-text-muted"
        data-copy-skip=""
      >
        <p className="m-0">{reason}</p>
        {action}
      </div>
      {sourceView}
    </>
  )
}

function DrawnDiagram({
  source,
  sourceView,
}: {
  readonly source: string
  readonly sourceView: ReactNode
}) {
  // A theme switch keeps the shown diagram until the new one is drawn, instead of suspending.
  const appearance = useDeferredValue(useAppearanceName())
  const drawing = use(drawMermaid(source, appearance))
  if (drawing.kind === 'not-drawn') {
    return <NotDrawn reason={drawing.reason} sourceView={sourceView} />
  }
  const kind = mermaidDiagramKind(source)
  return (
    <>
      <div className="overflow-x-auto p-3">
        <img
          src={drawing.src}
          width={drawing.width}
          height={drawing.height}
          alt={kind ? `Mermaid ${kind} diagram` : 'Mermaid diagram'}
          draggable={false}
          className="mx-auto block h-auto max-w-full"
          style={{ minWidth: Math.round(drawing.width * MIN_DIAGRAM_SCALE) }}
        />
      </div>
      <details className="border-t border-border">
        <summary
          className="cursor-pointer px-3 py-1.5 text-xs text-text-muted hover:text-text-secondary"
          data-copy-skip=""
        >
          Diagram source
        </summary>
        {sourceView}
      </details>
    </>
  )
}

/**
 * A settled ```mermaid block: the diagram, with its source in a disclosure. A diagram that cannot
 * be drawn (an unsupported type, a parse error, too long) shows its source and why. A long one
 * waits for a press, since its layout pauses the window.
 */
export function MermaidDiagram({
  source,
  sourceView,
}: {
  readonly source: string
  /** The block's highlighted source, shown under the diagram or in its place. */
  readonly sourceView: ReactNode
}) {
  const [requested, setRequested] = useState(false)
  const policy = mermaidDrawPolicy(source)
  if (policy === 'too-long') {
    return <NotDrawn reason="The diagram is too long to draw." sourceView={sourceView} />
  }
  if (policy === 'on-request' && !requested) {
    return (
      <NotDrawn
        reason="This diagram is large, and drawing it pauses the app for a moment."
        action={
          <Button variant="link" size="none" type="button" onClick={() => setRequested(true)}>
            Draw diagram
          </Button>
        }
        sourceView={sourceView}
      />
    )
  }
  // While the library loads the source stays where it was, so the block changes height once.
  return (
    <Suspense fallback={sourceView}>
      <DrawnDiagram source={source} sourceView={sourceView} />
    </Suspense>
  )
}
