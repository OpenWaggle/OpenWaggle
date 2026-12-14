import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import type {
  BrowserPreviewAutomationScope,
  BrowserPreviewAutomationServiceShape,
} from '../../ports/browser-preview-automation-service'
import { previewTabTargetParameters } from './browser-preview-automation-schemas-core'
import {
  authorizeBrowserPreviewTool,
  type BrowserPreviewAuthorizationModeResolver,
  browserPreviewTextResult,
  deniedBrowserPreviewResult,
  runBrowserPreviewEffect,
} from './browser-preview-automation-tool-support'

interface RegistrationInput {
  readonly pi: Pick<ExtensionAPI, 'registerTool'>
  readonly scope: BrowserPreviewAutomationScope
  readonly service: BrowserPreviewAutomationServiceShape
  readonly resolveAuthorizationMode: BrowserPreviewAuthorizationModeResolver
}

async function approved<T>(input: {
  readonly resolveAuthorizationMode: BrowserPreviewAuthorizationModeResolver
  readonly operation: string
  readonly params: unknown
  readonly signal?: AbortSignal
  readonly ctx: ExtensionContext
  readonly execute: () => Promise<T>
}) {
  const allowed = await authorizeBrowserPreviewTool(input)
  return allowed
    ? browserPreviewTextResult(input.operation, await input.execute())
    : deniedBrowserPreviewResult(input.operation)
}

export function registerBrowserPreviewRecordingTools(input: RegistrationInput) {
  input.pi.registerTool({
    name: 'preview_recording_start',
    label: 'Start browser recording',
    description: 'Start a bounded recording of the collaborative browser tab.',
    parameters: previewTabTargetParameters,
    executionMode: 'sequential',
    execute: (_id, params, signal, _update, ctx) =>
      approved({
        resolveAuthorizationMode: input.resolveAuthorizationMode,
        operation: 'start browser preview recording',
        params,
        ...(signal === undefined ? {} : { signal }),
        ctx,
        execute: () =>
          runBrowserPreviewEffect(input.service.startRecording(input.scope, params), signal),
      }),
  })

  input.pi.registerTool({
    name: 'preview_recording_stop',
    label: 'Stop browser recording',
    description: 'Stop the active browser recording and save it as a local evidence artifact.',
    parameters: previewTabTargetParameters,
    executionMode: 'sequential',
    execute: (_id, params, signal, _update, ctx) =>
      approved({
        resolveAuthorizationMode: input.resolveAuthorizationMode,
        operation: 'stop browser preview recording',
        params,
        ...(signal === undefined ? {} : { signal }),
        ctx,
        execute: () =>
          runBrowserPreviewEffect(input.service.stopRecording(input.scope, params), signal),
      }),
  })
}
