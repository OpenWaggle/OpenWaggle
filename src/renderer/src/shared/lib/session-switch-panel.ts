/**
 * The search fields that carry the chat route's panel. The Session route retains them across a
 * navigation that does not name them, so a navigation within a Session keeps its panel; one to
 * another Session shows that Session's own panel (shell/right-panel/session-switch-panel.ts).
 */
export const ROUTE_PANEL_SEARCH_KEYS = [
  'diff',
  'panel',
  'filePath',
  'fileLine',
  'fileRoot',
  'sidePanelExtensionId',
  'sidePanelId',
  'sidePanelPackagePath',
  'sidePanelContentHash',
] as const

let keepRequestedPanel = false

/**
 * Runs a navigation to another Session that keeps the panel it asks for, instead of the panel the
 * target Session remembers (ADR 0043). The Hive panel uses it so moving across a Hive keeps the
 * Hive panel open. The router reads the intent while it builds the location, which happens
 * synchronously inside `navigate`, so the intent never outlives `run`.
 */
export function navigateKeepingRequestedPanel(run: () => void) {
  keepRequestedPanel = true
  try {
    run()
  } finally {
    keepRequestedPanel = false
  }
}

/** Whether the navigation being built asked to keep its panel (see above). */
export function navigationKeepsRequestedPanel() {
  return keepRequestedPanel
}
