import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { VisualizationCheckInput } from './inline-visualization-check'
import type { BrowserPreviewAutomationServiceShape } from './browser-preview-automation-service'

/**
 * The Session Host's one headless browser (ADR 0094), loaded on first use. The agent's browser
 * tools and the Visualization check (ADR 0111) share it, so one Host runs one browser.
 */
export interface HostHeadlessBrowserShape {
  /** The agent's browser tools on the headless browser; fails when the browser module cannot load. */
  readonly service: EffectType<BrowserPreviewAutomationServiceShape, Error>
  /**
   * Runs a Visualization check on the browser without waiting for a download: a browser that is
   * not ready is in the result. `readSource` reads the fragment with a transcript reference's
   * authorization.
   */
  readonly checkVisualization: (
    request: VisualizationCheckInput,
    readSource: (request: {
      readonly sessionId: SessionId
      readonly sourcePath: string
    }) => Promise<InlineVisualizationReadResult>,
  ) => Promise<VisualizationCheckResult>
}

export class HostHeadlessBrowser extends Context.Service<
  HostHeadlessBrowser,
  HostHeadlessBrowserShape
>()('@openwaggle/HostHeadlessBrowser') {}
