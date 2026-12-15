import type { IpcEventMethod, IpcInvokeMethod } from './ipc-api-methods'

/** Result of a user-attested desktop tools recovery (ADR 0049). */
export type DesktopNativeRecoveryOutcome =
  | { readonly outcome: 'recovered' }
  | { readonly outcome: 'failed'; readonly message: string; readonly retryable: boolean }

/** GUI-local admission state; recovery is the user's explicit attestation, never automatic. */
export interface OpenWaggleDesktopApi {
  getDesktopNativeAdmissionIssue: IpcInvokeMethod<'app:get-native-admission-issue'>
  recoverDesktopNativeAdmission: IpcInvokeMethod<'app:recover-native-admission'>
  /**
   * The notice may have changed: the Session Host came back, refused a removal for terminals in
   * doubt, or could not be read the last time.
   */
  onDesktopNativeAdmissionChanged: IpcEventMethod<'app:native-admission-changed'>
  /** Why this GUI process never sends Usage statistics whatever the Setting says (#356). */
  getUsageStatisticsBlock: IpcInvokeMethod<'app:get-usage-statistics-block'>
  /** The optional onboarding question "How did you hear about OpenWaggle?" (ADR 0044). */
  getUsageStatisticsHeardFromQuestion: IpcInvokeMethod<'app:get-usage-statistics-heard-from-question'>
  answerUsageStatisticsHeardFrom: IpcInvokeMethod<'app:answer-usage-statistics-heard-from'>
  /** The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md). */
  detectOllama: IpcInvokeMethod<'first-run:detect-ollama'>
  connectOllama: IpcInvokeMethod<'first-run:connect-ollama'>
  prepareSampleProject: IpcInvokeMethod<'first-run:prepare-sample-project'>
}
