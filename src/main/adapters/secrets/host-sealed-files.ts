/**
 * The Session Host's secret files (ADR 0090), by the name an older version sealed them under with
 * the system keychain and the name the Host seals them under now. The keychain-sealed files are
 * never written or moved by this version, so a rollback still reads them; the desktop app moves
 * their values over once (`keychain-secret-move.ts`).
 *
 * Follow-up (ADR 0090, recorded 2026-12-14): the release after the one that ships this deletes
 * each keychain-sealed file the move recorded as moved, and this table's keychain half with it.
 */
export const KEYCHAIN_SEALED_FILE_NAMES = {
  webSearchKeys: 'web-search-keys.json',
  mcpVault: 'vault.json',
  mcpOAuthStates: 'oauth-states.json',
  profileCredentialExtension: '.credential',
} as const

export const HOST_SEALED_FILE_NAMES = {
  webSearchKeys: 'web-search-keys.host.json',
  mcpVault: 'vault.host.json',
  mcpOAuthStates: 'oauth-states.host.json',
  profileCredentialExtension: '.host-credential',
  /** Tokens saved in Settings > Connections > Source control (ADR 0098); never keychain-sealed. */
  sourceControlTokens: 'source-control-tokens.host.json',
} as const
