import { describe, expect, it } from 'vitest'
import { redactSecrets, redactSensitiveText, SECRET_REDACTION_RULES } from '../redact'

/** A random token tail, as a host writes one: letters of both cases and digits. */
const RANDOM = 'q7Hk2LmZ9xVb4NcR8tWp3YdF6gJs1KeA'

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

  // A password typed without percent-encoding: the delimiter is the last `@` of the authority. One
  // with a raw `/`, `#` or `?` does not parse as a URL; the proxy code never shows such an address.
  it.each(['S3cr@Et9', 'p@ss', 'S3cr%Et9', 'S3cr:Et9', 'a@b:c@d'])(
    'redacts the whole password %s of a URL',
    (password) => {
      expect(redactSensitiveText(`proxy "http://ana:${password}@proxy.example.com:3128" set`)).toBe(
        'proxy "http://ana:[REDACTED]@proxy.example.com:3128" set',
      )
    },
  )

  // An `@` past the authority is a path's, a query's or a fragment's, not the end of a password.
  it.each([
    'http://localhost:5173/@vite/client',
    'https://host:8443/a?to=x@y.z',
    'https://registry.example.com:4873/@scope%2fpkg/-/pkg-1.0.0.tgz',
    'http://host:8080#ana@example.com',
  ])('leaves %s as it is', (url) => {
    expect(redactSensitiveText(`fetching ${url} now`)).toBe(`fetching ${url} now`)
  })

  it('redacts only the password of an address with an @ in its password and in its path', () => {
    expect(redactSensitiveText('http://user:p@ss@host:8080/@scope/pkg')).toBe(
      'http://user:[REDACTED]@host:8080/@scope/pkg',
    )
  })

  it('stays linear on many URLs with a port and no @ in their authority', () => {
    const text = 'http://h:1/'.repeat(50_000) + '@'
    const started = performance.now()

    expect(redactSensitiveText(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it("redacts a password with a ' in it, and one of 2048 characters", () => {
    const long = 'p'.repeat(2048)

    expect(redactSensitiveText("proxy http://ana:it's-me@proxy:8080 set")).toBe(
      'proxy http://ana:[REDACTED]@proxy:8080 set',
    )
    expect(redactSensitiveText(`http://ana:${long}@proxy:8080`)).toBe(
      'http://ana:[REDACTED]@proxy:8080',
    )
  })

  // `"`, `<` and `>` are never raw in a URL; without them a password would run across JSON.
  it('leaves compact JSON holding a URL with a port and a later @ as it is', () => {
    const json = '{"registry":"http://localhost:4873","name":"@scope/pkg"}'

    expect(redactSensitiveText(json)).toBe(json)
  })

  // A `'` that closes a quoted string ends the text a password may take; one inside a word does not.
  it.each([
    "['http://localhost:3000','@scope/pkg']",
    "a='http://x:80';b='@y'",
    "f('http://h:1')@x",
  ])('leaves %s, whose quotes close before the @, as it is', (text) => {
    expect(redactSensitiveText(text)).toBe(text)
  })

  it("redacts a password with a ' before a letter or before its @", () => {
    expect(redactSensitiveText("http://user:pa'ss@proxy:8080")).toBe(
      'http://user:[REDACTED]@proxy:8080',
    )
    expect(redactSensitiveText("http://user:pass'@proxy:8080")).toBe(
      'http://user:[REDACTED]@proxy:8080',
    )
  })

  // The worst case for the password's bound: 16 scheme starts per `://`, each password one
  // character too long. Measured at about 35 ms for 1 MB on Node.js 26.
  it('stays linear on 1 MB of dotted schemes before passwords with no @', () => {
    const unit = `${'a.'.repeat(16)}a://a:${'x:'.repeat(1025)}`
    const text = unit.repeat(Math.ceil(1_000_000 / unit.length))
    const started = performance.now()

    expect(redactSensitiveText(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  // The worst case for the `'` rule: a `'` before every other character, none closing a string.
  // Measured at about 45 ms for 1 MB on Node.js 26, and twice that for 2 MB.
  it("stays linear on 1 MB of passwords full of ' with no @", () => {
    const unit = `${'a.'.repeat(16)}a://a:${"x'".repeat(1025)} `
    const text = unit.repeat(Math.ceil(1_000_000 / unit.length))
    const started = performance.now()

    expect(redactSensitiveText(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('redacts a password with no user name', () => {
    expect(redactSensitiveText('http://:S3cr3t@proxy:8080')).toBe('http://:[REDACTED]@proxy:8080')
  })

  // redact.ts had no source control host's token but ghp_ and github_pat_: the agent tools, the
  // GitLab driver and the change-request service each kept a list, and the lists had drifted.
  // A random tail of 20 or more holds a digit or a capital; these samples do, as real ones do.
  it.each([
    ['a GitLab personal token', `glpat-${RANDOM.slice(0, 20)}`],
    ['a GitLab feature flag token', `glffct-${RANDOM.slice(0, 20)}`],
    ['a GitLab runner registration token', `GR1348941${RANDOM.slice(0, 20)}`],
    ['a TanStack Source token', `tsp_${RANDOM}`],
    ['a TanStack Source agent token', `tsa_${RANDOM}`],
    ['a TanStack Source share token', `tsh_${RANDOM}`],
    ['a TanStack Source token from before its rename', `gfa_${RANDOM}`],
    // redact.ts: the class stopped at `.`, and left a routable token's suffix behind.
    ['a routable GitLab token, dots and all', `glpat-${RANDOM.slice(0, 27)}.01.0a1b2c3d4`],
  ])('redacts %s', (_name, token) => {
    expect(redactSensitiveText(`the host said ${token} here`)).toBe(
      'the host said [REDACTED_TOKEN] here',
    )
  })

  // redact.ts: `ghp_` kept its own rule with a trailing \b, so a token followed by `_` went whole
  // while the same with `gho_` was redacted.
  it.each(['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'])(
    'redacts a %s token followed by _',
    (prefix) => {
      expect(redactSensitiveText(`x ${prefix}${RANDOM}_tail`)).toBe(
        'x [REDACTED_GITHUB_TOKEN]_tail',
      )
    },
  )

  // redact.ts: any word with a prefix and 20 more characters went as a token.
  it.each([
    'src/main/tsp_xxxxxxxxxxxxxxxxxxxxxxxx.ts',
    'tsp_helper_function_name_for_parsing_things',
    `mona-glft-${RANDOM}`,
  ])('leaves %s, which is no token', (text) => {
    expect(redactSensitiveText(text)).toBe(text)
  })

  it("redacts gh's Authorization: token header, and leaves prose after the same words", () => {
    expect(redactSensitiveText(`Authorization: token ${'0123456789abcdef'.repeat(3)}`)).toBe(
      'Authorization: token [REDACTED_TOKEN]',
    )
    expect(redactSensitiveText('Authorization: token required for this route')).toBe(
      'Authorization: token required for this route',
    )
  })

  it('stays linear on a long run of dotted words', () => {
    const text = `${'a.'.repeat(200_000)} done`
    const started = performance.now()

    expect(redactSensitiveText(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  // Issue #796: labelled-credential's \b + lazy [A-Za-z0-9_-]*? retried from every hyphen boundary.
  it.each([
    ['hyphenated identifiers', 'a-'.repeat(500_000)],
    ['underscored identifiers', 'a_'.repeat(500_000)],
    ['repeated credential words', 'token-'.repeat(170_000)],
  ])('stays linear on a 1 MB run of %s with no separator', (_name, text) => {
    const started = performance.now()

    expect(redactSensitiveText(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1_000)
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
