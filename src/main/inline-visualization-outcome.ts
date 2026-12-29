/**
 * Measures Inline visualizations for Usage statistics (ADR 0111). The protocol handler summarizes
 * each source it serves ({@link rememberInlineVisualizationSource}); when the window reports that
 * it stopped showing a visualization, {@link recordInlineVisualizationOutcome} reduces the report
 * and that summary to one `visualization.shown` observation. The report holds the fragment's own
 * messages and URLs and the source holds its text: both stay here, and only the structured summary
 * of `usage-statistics-visualization.ts` is recorded.
 */
import type { InlineVisualizationOutcomeReport } from '@shared/types/inline-visualization'
import { visualizationShownProperties } from './domain/usage-statistics/usage-statistics-visualization'
import {
  summarizeVisualizationSource,
  type VisualizationSourceSummary,
} from './domain/usage-statistics/usage-statistics-visualization-source'
import { reportError } from './error-reporting'
import { isUsageStatisticsEnabled } from './usage-statistics/usage-statistics-enablement'
import { recordUsageStatistics } from './usage-statistics/usage-statistics-recorder'

/** Sources remembered between serving one and the window reporting on it. */
const MAX_REMEMBERED_SOURCES = 64

const rememberedSources = new Map<string, VisualizationSourceSummary>()

function sourceKey(sessionId: string, sourcePath: string) {
  return `${sessionId}\u0000${sourcePath}`
}

function remember(input: {
  readonly sessionId: string
  readonly sourcePath: string
  readonly contents: string
}) {
  const key = sourceKey(input.sessionId, input.sourcePath)
  rememberedSources.delete(key)
  rememberedSources.set(key, summarizeVisualizationSource(input.contents))
  if (rememberedSources.size > MAX_REMEMBERED_SOURCES) {
    const oldest = rememberedSources.keys().next()
    if (!oldest.done) rememberedSources.delete(oldest.value)
  }
}

/**
 * Summarizes a source the protocol just served, only while statistics are on. The summary is
 * keyed by Session and path, so a later report finds the source it describes; the newest wins.
 * Never throws: the visualization is served whether or not its summary could be kept.
 */
export function rememberInlineVisualizationSource(input: {
  readonly sessionId: string
  readonly sourcePath: string
  readonly contents: string
}) {
  try {
    if (isUsageStatisticsEnabled()) remember(input)
  } catch {
    // OpenWaggle's own measurement code failed: a fixed message, never the source or its path.
    reportError(new Error('Inline visualization source summary failed'), 'application')
  }
}

/** Records one `visualization.shown` for the report, while statistics are on. Never throws. */
export function recordInlineVisualizationOutcome(report: InlineVisualizationOutcomeReport) {
  if (!isUsageStatisticsEnabled()) return
  try {
    const properties = visualizationShownProperties({
      report,
      source:
        report.unavailableReason === undefined
          ? rememberedSources.get(sourceKey(report.sessionId, report.sourcePath))
          : undefined,
    })
    if (properties !== null) recordUsageStatistics({ kind: 'visualization-shown', properties })
  } catch {
    // OpenWaggle's own measurement code failed: a fixed message, never the report's content.
    reportError(new Error('Inline visualization measurement failed'), 'application')
  }
}

export function forgetRememberedInlineVisualizationSourcesForTests() {
  rememberedSources.clear()
}
