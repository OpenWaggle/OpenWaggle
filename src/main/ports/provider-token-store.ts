import type { SourceControlProviderId } from '@shared/types/change-request'

/** A token saved in Settings for one Source control host, without the token. */
export interface SavedProviderToken {
  readonly provider: SourceControlProviderId
  readonly host: string
  /** When it was last saved, in milliseconds since the epoch. */
  readonly savedAt: number
}

/**
 * The tokens a person saved in Settings > Connections > Source control, one per provider and host
 * (ADR 0098). A token is a secret: it is sealed like the Host's other secrets, listed without
 * opening it, and read only by the Session Host to act on the person's behalf.
 */
export interface ProviderTokenStore {
  /** The saved tokens, read without opening any. */
  readonly list: () => Promise<readonly SavedProviderToken[]>
  /** The saved token, or null when none is saved. Rejects when one is saved but does not open. */
  readonly read: (provider: SourceControlProviderId, host: string) => Promise<string | null>
  readonly save: (provider: SourceControlProviderId, host: string, token: string) => Promise<void>
  readonly remove: (provider: SourceControlProviderId, host: string) => Promise<void>
}
