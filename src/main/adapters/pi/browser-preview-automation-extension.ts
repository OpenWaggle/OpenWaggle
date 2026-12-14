import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type {
  BrowserPreviewAutomationScope,
  BrowserPreviewAutomationServiceShape,
} from '../../ports/browser-preview-automation-service'
import { registerBrowserPreviewInspectionTools } from './browser-preview-automation-inspection-tools'
import { registerBrowserPreviewInteractionTools } from './browser-preview-automation-interaction-tools'
import { registerBrowserPreviewNavigationTools } from './browser-preview-automation-navigation-tools'
import { registerBrowserPreviewRecordingTools } from './browser-preview-automation-recording-tools'
import type { BrowserPreviewAuthorizationModeResolver } from './browser-preview-automation-tool-support'
import { BROWSER_PREVIEW_AUTOMATION_RULE } from './browser-preview-automation-system-prompt'
import { announceOnDemandTools, onDemandToolRegistration } from './openwaggle-on-demand-tools'

export function createBrowserPreviewAutomationExtension(input: {
  readonly scope: BrowserPreviewAutomationScope
  readonly service: BrowserPreviewAutomationServiceShape
  /** The Run's access mode, for a call with no one to approve it. */
  readonly resolveAuthorizationMode: BrowserPreviewAuthorizationModeResolver
}) {
  const factory: ExtensionFactory = (pi) => {
    const registration = {
      pi: onDemandToolRegistration(pi),
      scope: input.scope,
      service: input.service,
      resolveAuthorizationMode: input.resolveAuthorizationMode,
    }
    registerBrowserPreviewInspectionTools(registration)
    registerBrowserPreviewNavigationTools(registration)
    registerBrowserPreviewInteractionTools(registration)
    registerBrowserPreviewRecordingTools(registration)
    announceOnDemandTools(pi, { rule: BROWSER_PREVIEW_AUTOMATION_RULE })
  }
  return factory
}
