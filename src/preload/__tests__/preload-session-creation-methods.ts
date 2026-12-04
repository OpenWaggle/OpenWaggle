import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The preload bridge's methods that start a Session, a Chat included (ADR 0075). */
export const PRELOAD_SESSION_CREATION_METHODS = [
  'createSession',
  'createChat',
  'forkSessionToNew',
  'cloneSessionToNew',
] as const satisfies readonly (keyof OpenWaggleApi)[]
