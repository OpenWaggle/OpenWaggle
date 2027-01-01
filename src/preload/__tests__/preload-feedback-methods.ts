/** Feedback, diagnostics, and external-shell methods the preload bridge exposes. */
import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

export const PRELOAD_FEEDBACK_METHODS: readonly (keyof OpenWaggleApi)[] = [
  'checkGhCli',
  'collectDiagnostics',
  'getRecentLogs',
  'submitFeedback',
  'generateFeedbackMarkdown',
  'checkGithubStar',
  'starOpenWaggleRepo',
  'openExternal',
  'fetchFavicon',
  'getProjectIcon',
]
