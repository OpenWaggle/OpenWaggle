import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The preload methods behind bounded Session reads (B5), pending reports, and batched account read. */
export const PRELOAD_SESSION_DATA_METHODS = [
  'listTurnDiffFiles',
  'searchSessionTree',
  'getAuthAccountInfos',
  'listSessionPendingReports',
  'wakeSessionForPendingReports',
] as const satisfies readonly (keyof OpenWaggleApi)[]
