import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The preload bridge's methods that start a Session, a Chat included, or move a Chat (ADR 0076). */
export const PRELOAD_SESSION_CREATION_METHODS = [
  'createSession',
  'createChat',
  'moveChatToProject',
  'forkSessionToNew',
  'cloneSessionToNew',
] as const satisfies readonly (keyof OpenWaggleApi)[]
