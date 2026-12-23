import type { ReactNode } from 'react'
import { Suspense, use } from 'react'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { drawMermaid, mermaidDiagramKind } from '@/shared/lib/mermaid-diagram'

/** A diagram may shrink to the column down to this share of its size, then it scrolls. */
const MIN_DIAGRAM_SCALE = 0.7

function DrawnDiagram({
  source,
  sourceView,
}: {
  readonly source: string
  readonly sourceView: ReactNode
}) {
  const appearance = useAppearanceName()
  const drawing = use(drawMermaid(source, appearance))
  if (drawing.kind === 'not-drawn') {
    return (
      <>
        <p className="m-0 px-3 pt-2 text-xs text-text-muted" data-copy-skip="">
          {drawing.reason}
        </p>
        {sourceView}
      </>
    )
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
 * be drawn (an unsupported type, a parse error) shows its source and why.
 */
export function MermaidDiagram({
  source,
  sourceView,
}: {
  readonly source: string
  /** The block's highlighted source, shown under the diagram or in its place. */
  readonly sourceView: ReactNode
}) {
  return (
    <Suspense
      fallback={
        <p className="m-0 px-3 py-6 text-center text-xs text-text-muted" role="status">
          Drawing diagram…
        </p>
      }
    >
      <DrawnDiagram source={source} sourceView={sourceView} />
    </Suspense>
  )
}
