import type { SessionId } from '@shared/types/brand'
import type {
  BrowserPreviewAutomationAppearanceInput,
  BrowserPreviewAutomationAppearanceResult,
  BrowserPreviewAutomationClickInput,
  BrowserPreviewAutomationEvaluateInput,
  BrowserPreviewAutomationNavigateInput,
  BrowserPreviewAutomationOpenInput,
  BrowserPreviewAutomationPressInput,
  BrowserPreviewAutomationRecordingArtifact,
  BrowserPreviewAutomationRecordingStatus,
  BrowserPreviewAutomationResizeInput,
  BrowserPreviewAutomationResizeResult,
  BrowserPreviewAutomationScrollInput,
  BrowserPreviewAutomationSnapshot,
  BrowserPreviewAutomationStatus,
  BrowserPreviewAutomationTarget,
  BrowserPreviewAutomationTypeInput,
  BrowserPreviewAutomationWaitInput,
} from '@shared/types/browser-preview-automation'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

/**
 * A browser action failure the desktop can show happened before the action changed anything. The
 * desktop executor reports it as a plain failure with its reason; any other failure of an action
 * may have acted first, so it stays uncertain and is never replayed.
 */
export abstract class BrowserPreviewDefiniteFailureError extends Error {
  abstract readonly code: string
}

/**
 * The desktop refused the operation before it acted on anything: the Session has no such preview,
 * no window shows it, or agent browser access is off. Unlike a failure part way through, the
 * desktop is unchanged, so the agent gets the reason and can act on it (open a preview first).
 */
export class BrowserPreviewActionRefusedError extends BrowserPreviewDefiniteFailureError {
  readonly code = 'browser_preview_action_refused'

  constructor(message: string) {
    super(message)
    this.name = 'BrowserPreviewActionRefusedError'
  }
}

/**
 * The action started but failed at a step that provably came before its first effect: a script
 * that did not parse, so no code ran; a click target never found, so no input was dispatched; a
 * navigation whose connection failed before any request reached a server (#581).
 */
export class BrowserPreviewActionNotPerformedError extends BrowserPreviewDefiniteFailureError {
  readonly code = 'browser_preview_action_not_performed'

  constructor(message: string) {
    super(message)
    this.name = 'BrowserPreviewActionNotPerformedError'
  }
}

export interface BrowserPreviewAutomationScope {
  readonly sessionId: SessionId
  readonly workingPath: string
}

export interface BrowserPreviewAutomationServiceShape {
  readonly status: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationTarget,
  ) => EffectType<BrowserPreviewAutomationStatus, Error>
  readonly open: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationOpenInput,
  ) => EffectType<BrowserPreviewAutomationStatus, Error>
  readonly navigate: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationNavigateInput,
  ) => EffectType<BrowserPreviewAutomationStatus, Error>
  readonly resize: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationResizeInput,
  ) => EffectType<BrowserPreviewAutomationResizeResult, Error>
  readonly setAppearance: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationAppearanceInput,
  ) => EffectType<BrowserPreviewAutomationAppearanceResult, Error>
  readonly snapshot: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationTarget,
  ) => EffectType<BrowserPreviewAutomationSnapshot, Error>
  readonly click: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationClickInput,
  ) => EffectType<void, Error>
  readonly type: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationTypeInput,
  ) => EffectType<void, Error>
  readonly press: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationPressInput,
  ) => EffectType<void, Error>
  readonly scroll: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationScrollInput,
  ) => EffectType<void, Error>
  readonly evaluate: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationEvaluateInput,
  ) => EffectType<unknown, Error>
  readonly waitFor: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationWaitInput,
  ) => EffectType<void, Error>
  readonly startRecording: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationTarget,
  ) => EffectType<BrowserPreviewAutomationRecordingStatus, Error>
  readonly stopRecording: (
    scope: BrowserPreviewAutomationScope,
    input: BrowserPreviewAutomationTarget,
  ) => EffectType<BrowserPreviewAutomationRecordingArtifact, Error>
}

/**
 * Where a browser operation tells the person what it waits for while it runs, such as the Host's
 * first browser download (ADR 0091). The agent tools provide it for each call, so the message
 * shows in the tool's row as it runs; an operation without it says nothing.
 */
export class BrowserPreviewAutomationNotices extends Context.Service<
  BrowserPreviewAutomationNotices,
  { readonly notify: (message: string) => void }
>()('@openwaggle/BrowserPreviewAutomationNotices') {}

export class BrowserPreviewAutomationService extends Context.Service<
  BrowserPreviewAutomationService,
  BrowserPreviewAutomationServiceShape
>()('@openwaggle/BrowserPreviewAutomationService') {}
