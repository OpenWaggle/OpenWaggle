/**
 * Opt-in gate for visualization outcome reporting (ADR 0111). `main.tsx` turns it on at app boot
 * without pulling the reporter or diagnostics into the initial bundle; the lazy visualization chunk
 * starts the reporter on its first mount only when this gate is on, keeping component tests isolated.
 */
let enabled = false

export function enableInlineVisualizationOutcomeReporting() {
  enabled = true
}

export function isInlineVisualizationOutcomeReportingEnabled() {
  return enabled
}
