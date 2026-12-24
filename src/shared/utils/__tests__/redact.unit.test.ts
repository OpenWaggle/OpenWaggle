import { describe, expect, it } from 'vitest'
import { redactSecrets, redactSensitiveText, SECRET_REDACTION_RULES } from '../redact'

describe('redactSensitiveText', () => {
  it('redacts private keys', () => {
    const input = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow...\n-----END RSA PRIVATE KEY-----'
    expect(redactSensitiveText(input)).toBe('[REDACTED_PRIVATE_KEY]')
  })

  it('redacts Bearer tokens', () => {
    const input = 'Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9'
    expect(redactSensitiveText(input)).toContain('Bearer [REDACTED_TOKEN]')
  })

  it('redacts sk- API keys', () => {
    const input = 'key=sk-1234567890abcdefghij'
    expect(redactSensitiveText(input)).toContain('[REDACTED_API_KEY]')
  })

  it('redacts GitHub PATs', () => {
    const input = 'token=github_pat_11ABCDEFGHIJKLMNOPQRST_abcdefghijklmnopqrstuvwxyz1234567890'
    expect(redactSensitiveText(input)).toContain('[REDACTED_GITHUB_TOKEN]')
  })

  it('redacts ghp_ tokens', () => {
    const input = 'ghp_ABCDEFGHIJKLMNOPQRSTtoken'
    expect(redactSensitiveText(input)).toContain('[REDACTED_GITHUB_TOKEN]')
  })

  // Review finding: only Bearer, sk-, and GitHub tokens were redacted before errors were published.
  it('redacts labelled credentials, Basic auth, and common provider key formats', () => {
    const input = [
      'x-api-key: AIzaSyA1234567890abcdefghijklmnopqrstu',
      'api_key=0123456789abcdef',
      'Authorization: Basic dXNlcjpwYXNzd29yZA==',
      '{"password": "hunter22hunter"}',
      'AKIAABCDEFGHIJKLMNOP',
    ].join('\n')
    const output = redactSensitiveText(input)
    for (const secret of [
      'AIzaSyA1234567890',
      '0123456789abcdef',
      'dXNlcjpwYXNzd29yZA',
      'hunter22hunter',
      'AKIAABCDEFGHIJKLMNOP',
    ]) {
      expect(output).not.toContain(secret)
    }
  })

  it('redacts credentials named by environment variables and prose labels', () => {
    const input = [
      'ANTHROPIC_API_KEY=abcdef1234567890',
      'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENG',
      'NPM_TOKEN=npm_abcdefghij123456',
      'API key: xyz9876543210',
    ].join('\n')
    const output = redactSensitiveText(input)
    for (const secret of [
      'abcdef1234567890',
      'wJalrXUtnFEMIK7MDENG',
      'npm_abcdefghij123456',
      'xyz9876543210',
    ]) {
      expect(output).not.toContain(secret)
    }
    expect(output).toContain('ANTHROPIC_API_KEY=[REDACTED]')
  })

  it('does not redact ordinary words that resemble credential labels', () => {
    const input = 'token_count=483 and tokens used: 1024'
    expect(redactSensitiveText(input)).toBe(input)
  })

  it('leaves non-sensitive text unchanged', () => {
    const input = 'This is a normal log line with no secrets'
    expect(redactSensitiveText(input)).toBe(input)
  })

  it('handles empty string', () => {
    expect(redactSensitiveText('')).toBe('')
  })

  it('redacts the password of a URL', () => {
    expect(
      redactSensitiveText(
        'proxy http://ana:s3cret@proxy.example.com:3128 and ssh://git@github.com',
      ),
    ).toBe('proxy http://ana:[REDACTED]@proxy.example.com:3128 and ssh://git@github.com')
  })
})

describe('redactSecrets', () => {
  it('names each kind of secret it removed once, never the value', () => {
    const input = 'api_key=0123456789abcdef and AKIAABCDEFGHIJKLMNOP and AKIAQRSTUVWXYZ012345'
    expect(redactSecrets(input, SECRET_REDACTION_RULES)).toEqual({
      text: 'api_key=[REDACTED] and [REDACTED_ACCESS_KEY] and [REDACTED_ACCESS_KEY]',
      kinds: ['access-key', 'labelled-credential'],
    })
  })

  it('names nothing for text without secrets', () => {
    expect(redactSecrets('plain words', SECRET_REDACTION_RULES)).toEqual({
      text: 'plain words',
      kinds: [],
    })
  })
})
