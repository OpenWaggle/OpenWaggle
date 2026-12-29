import type { VisualizationCheckFinding } from '@shared/types/inline-visualization-check'

/** One `visualize_preview` call the model made and what the mocked tool answered. */
export interface PreviewCallRecord {
  readonly path: string
  readonly mode: string | null
  readonly status: 'clean' | 'failed' | 'static-only'
  readonly referenceLine: string | null
  readonly findings: readonly VisualizationCheckFinding[]
  /** How many files the model had written when it made the call, to order calls and writes. */
  readonly writesBefore: number
}

export interface WriteRecord {
  readonly path: string
  readonly content: string
}

export interface ReadRecord {
  readonly path: string
  /** How many files the model had written when it read, to tell reading before writing. */
  readonly writesBefore: number
}

/** What a model did in one run of a case, as recorded by the tools of the harness. */
export interface VisualizeEvalRun {
  readonly writes: readonly WriteRecord[]
  readonly reads: readonly ReadRecord[]
  readonly shellCommands: readonly string[]
  readonly previews: readonly PreviewCallRecord[]
  readonly toolSearches: number
  readonly finalText: string
}

export interface VisualizeEvalGrade {
  readonly pass: boolean
  readonly reason: string
}

export interface VisualizeEvalCase {
  readonly id: string
  readonly prompt: string
  /** The first check fails with this finding, whatever the file holds, so a fix has to follow. */
  readonly failFirstCheckWith?: VisualizationCheckFinding
  readonly grade: (run: VisualizeEvalRun) => VisualizeEvalGrade
}
