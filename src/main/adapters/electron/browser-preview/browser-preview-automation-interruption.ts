/** Human input or tab disposal took the tab from the agent's action before it finished. */
export class BrowserPreviewAutomationInterruptedError extends Error {
  constructor() {
    super('Browser preview action was interrupted by human input or tab disposal.')
    this.name = 'BrowserPreviewAutomationInterruptedError'
  }
}
