import { describe, expect, it } from 'vitest'
import { mapLegacyOAuthState } from '../oauth-state-migration'
import { ISSUER, oldOAuthState, TOKENS } from './oauth-migration.test-support'

const SERVER_URL = 'https://mcp.sentry.dev/mcp'

function withLifetime(expiresIn: number | string) {
  return oldOAuthState({ tokensByIssuer: { [ISSUER]: { ...TOKENS, expires_in: expiresIn } } })
}

function migratedLifetime(expiresIn: number | string) {
  const mapping = mapLegacyOAuthState(withLifetime(expiresIn), SERVER_URL)
  return mapping.kind === 'state' ? mapping.state.tokens?.expires_in : mapping
}

describe("an old sign-in's token lifetime", () => {
  it('migrates as a number, whether stored as one or as text', () => {
    expect(migratedLifetime(3600)).toBe(3600)
    expect(migratedLifetime('3600')).toBe(3600)
    expect(migratedLifetime(' 3600 ')).toBe(3600)
  })

  it('refuses text that is not a number instead of migrating NaN or 0', () => {
    for (const lifetime of ['abc', '', '  ', 'NaN']) {
      expect(() => mapLegacyOAuthState(withLifetime(lifetime), SERVER_URL)).toThrow()
    }
  })
})
