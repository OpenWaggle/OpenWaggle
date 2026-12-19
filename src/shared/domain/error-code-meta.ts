import type { AgentErrorCode } from '../types/errors'
import { PI_SESSION_FILE_PROBLEM } from './pi-session-file-messages'
import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from './session-host-unreachable'
import { WORKSPACE_SETUP_PROBLEM } from './workspace-setup-messages'
import { WORKTREE_PREPARATION_PROBLEM } from './worktree-preparation-messages'

export interface ErrorCodeMeta {
  readonly userMessage: string
  readonly suggestion?: string
  readonly retryable: boolean
  /**
   * The error's own message says what happened and what to do, so it is shown from this text on,
   * without the `Error:` or wrapper text before it.
   */
  readonly messageFrom?: string
  /**
   * The provider's own text is shown under the headline: it says what the headline cannot, such
   * as when a limit resets ("Try again in ~33 min") or who can raise it.
   */
  readonly showsProviderMessage?: boolean
}

/** What each error code shows: its headline, what to do, and whether a retry can help. */
export const ERROR_CODE_META: Record<AgentErrorCode, ErrorCodeMeta> = {
  'api-key-invalid': {
    userMessage: 'Invalid API key',
    suggestion: 'Check your API key in Settings.',
    retryable: false,
  },
  'session-expired': {
    userMessage: 'Provider credentials expired',
    suggestion:
      'Renew them, then try again. For an AWS SSO profile, run aws sso login for that profile. For a provider you signed in to, sign in again in Settings > Connections.',
    retryable: false,
  },
  'insufficient-credits': {
    userMessage: 'Insufficient API credits',
    suggestion:
      'Your credit balance is too low. Purchase more credits or try a different provider.',
    retryable: false,
  },
  'usage-limit-reached': {
    userMessage: 'Usage limit reached',
    suggestion:
      "Your plan's usage limit with this provider is used up. Wait for it to reset, or choose another connection or model.",
    retryable: false,
    showsProviderMessage: true,
  },
  'rate-limited': {
    userMessage: 'Rate limited by provider',
    suggestion: 'Wait a moment and try again.',
    retryable: true,
  },
  'provider-down': {
    userMessage: 'Provider is temporarily unavailable',
    suggestion: 'The provider may be experiencing issues. Try again shortly.',
    retryable: true,
  },
  'model-not-found': {
    userMessage: 'Model not found',
    suggestion: 'The selected model may not be available — try a different one.',
    retryable: false,
  },
  'provider-unavailable': {
    userMessage: 'Provider connection failed',
    suggestion: 'Check that the provider is reachable from this computer, then try again.',
    retryable: true,
  },
  'connection-reset': {
    userMessage: 'The connection to the provider dropped',
    suggestion:
      'The provider closed the connection or stopped answering before the reply finished, and the automatic retries failed too. This usually follows a network change, such as the computer waking from sleep or a VPN reconnecting, or a provider that is slow to answer. Try again. Long pauses may require a higher Pi HTTP idle timeout.',
    retryable: true,
  },
  'connection-corrupted': {
    userMessage: "The provider's response was damaged on the way",
    suggestion:
      'Part of the reply failed its encryption check, so it was discarded. This usually follows a network change, such as the computer waking from sleep or a VPN reconnecting, or software that inspects HTTPS traffic. Try again.',
    retryable: true,
  },
  'session-not-found': {
    userMessage: 'Session not found',
    suggestion: 'The session may have been deleted. Start a new session.',
    retryable: false,
  },
  'no-project': {
    userMessage: 'No project selected',
    suggestion: 'Select a project folder before starting Waggle mode.',
    retryable: false,
  },
  'persist-failed': {
    userMessage: "This response couldn't be saved",
    suggestion:
      'The reply finished but was not written to the session, so it will not be there after a reload. Open the logs for details.',
    retryable: true,
  },
  'context-overflow': {
    userMessage: 'Context window exceeded',
    suggestion: 'Start a new branch or switch to a model with a larger context window.',
    retryable: true,
  },
  'runtime-package-manager-unavailable': {
    userMessage: 'Runtime package manager unavailable',
    suggestion: 'OpenWaggle could not run npm while loading Pi extensions. Check the app logs.',
    retryable: false,
  },
  'pi-session-file-deleted': {
    userMessage: "This Session's Pi session file cannot be used",
    retryable: false,
    messageFrom: PI_SESSION_FILE_PROBLEM,
  },
  'worktree-preparation-mismatch': {
    userMessage: 'This worktree no longer matches its saved preparation',
    retryable: false,
    messageFrom: WORKTREE_PREPARATION_PROBLEM,
  },
  'workspace-setup-blocked': {
    userMessage: 'Workspace setup has not finished',
    retryable: false,
    messageFrom: WORKSPACE_SETUP_PROBLEM,
  },
  'session-host-not-reached': {
    userMessage: 'The Session Host could not be reached',
    suggestion:
      'Your message is back in the composer. OpenWaggle keeps trying to reach the Session Host; send the message again once it does.',
    // Retry would send the text the composer already holds again.
    retryable: false,
    messageFrom: SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  },
  'session-host-unanswered': {
    userMessage: 'The Session Host did not answer',
    suggestion:
      'Your message is back in the composer. Once the Session Host answers again, check whether the message arrived before you send it again.',
    // The message may have arrived: Retry could send it twice.
    retryable: false,
    messageFrom: SESSION_HOST_SEND_UNANSWERED_MESSAGE,
  },
  unknown: {
    userMessage: 'Something went wrong',
    retryable: true,
  },
}
