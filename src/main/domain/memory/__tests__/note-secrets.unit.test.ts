import { describe, expect, it } from 'vitest'
import { scrubNoteForSaving, scrubNoteSecrets, scrubSecrets } from '../note-secrets'

/* Fake secrets are joined at run time so secret scanners never see a whole one in the source. */
const fake = (...parts: string[]) => parts.join('')

const SECRETS = {
  openAiKey: fake('sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0'),
  githubToken: fake('ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2'),
  githubOauthToken: fake('gho', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2'),
  githubPat: fake('github', '_pat_', '11ABCDEFG0123456789_abcdefghij'),
  awsKey: fake('AKIA', 'ABCDEFGHIJKLMNOP'),
  slackToken: fake('xox', 'b-', '1234567890-abcdefghijkl'),
  jwt: fake(
    'eyJ',
    'hbGciOiJIUzI1NiJ9',
    '.eyJ',
    'zdWIiOiIxMjM0NTY3ODkwIn0',
    '.',
    'SflKxwRJSMeKKF2QT4fwpM',
  ),
  stripeKey: fake('sk', '_live_', 'A1b2C3d4E5f6G7h8I9j0'),
  privateKey: fake(
    '-----BEGIN ',
    'OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END ',
    'OPENSSH PRIVATE KEY-----',
  ),
  randomToken: fake('Q7xK2mP9vL4nR8tW', '3yB6cH1jF5gD0sZa'),
} as const

describe('scrubSecrets', () => {
  it.each([
    ['an OpenAI key', `My key is ${SECRETS.openAiKey} for the hobby project`, 'api-key'],
    ['a GitHub token', `Deploy with ${SECRETS.githubToken}`, 'github-token'],
    ['a GitHub OAuth token', `Token ${SECRETS.githubOauthToken} from the CLI`, 'github-token'],
    ['a fine-grained GitHub token', `PAT ${SECRETS.githubPat}`, 'github-token'],
    ['an AWS access key', `AWS key ${SECRETS.awsKey}`, 'access-key'],
    ['a Slack token', `Bot ${SECRETS.slackToken}`, 'slack-token'],
    ['a JWT', `Session ${SECRETS.jwt}`, 'jwt'],
    ['a Stripe key', `Stripe ${SECRETS.stripeKey}`, 'api-key'],
    ['a private key block', `Key: ${SECRETS.privateKey}`, 'private-key'],
    [
      'a private key cut short',
      'Key: -----BEGIN RSA PRIVATE KEY----- MIIEowIBAAKCAQEA',
      'private-key',
    ],
    ['a bearer token', 'Send Authorization: Bearer abc123def456ghi789', 'bearer-token'],
    ['a password pair', 'router password=hunter22hunter', 'labelled-credential'],
    [
      'a password in a URL',
      'Grafana at https://admin:s3cretPass@grafana.local/',
      'url-credentials',
    ],
    ['a long random token', `The share code is ${SECRETS.randomToken}`, 'random-token'],
  ])('removes %s and names its kind', (_label, text, kind) => {
    const scrubbed = scrubSecrets(text)
    expect(scrubbed.removed).toContain(kind)
    expect(scrubbed.text).toContain('[REDACTED')
    for (const secret of Object.values(SECRETS)) expect(scrubbed.text).not.toContain(secret)
    expect(scrubbed.text).not.toMatch(/hunter22hunter|s3cretPass|abc123def456|MIIEow/u)
  })

  it('removes the whole password of a URL, an unencoded @ in it included', () => {
    expect(scrubSecrets('Proxy http://user:p@ss@proxy.local:8080 set').text).toBe(
      'Proxy http://user:[REDACTED]@proxy.local:8080 set',
    )
  })

  // An `@` past the authority is a path's, a query's or a fragment's: the note holds no secret.
  it.each([
    'http://localhost:5173/@vite/client',
    'https://host:8443/a?to=x@y.z',
    'https://registry.example.com:4873/@scope%2fpkg/-/pkg-1.0.0.tgz',
    "['http://localhost:3000','@scope/pkg']",
  ])('finds no secret in %s', (url) => {
    expect(scrubSecrets(`Dev server at ${url}`)).toEqual({
      text: `Dev server at ${url}`,
      removed: [],
    })
  })

  it('keeps the user name of a URL and the text around a secret', () => {
    expect(scrubSecrets('Grafana at https://admin:s3cretPass@grafana.local/').text).toBe(
      'Grafana at https://admin:[REDACTED]@grafana.local/',
    )
    expect(scrubSecrets(`Use ${SECRETS.githubToken} for CI`).text).toBe(
      'Use [REDACTED_GITHUB_TOKEN] for CI',
    )
  })

  it('names each kind once, in rule order', () => {
    const scrubbed = scrubSecrets(`${SECRETS.awsKey} ${SECRETS.slackToken} ${SECRETS.awsKey}`)
    expect(scrubbed.removed).toEqual(['slack-token', 'access-key'])
  })

  it('changes nothing on a second pass', () => {
    const once = scrubSecrets(Object.values(SECRETS).join(' and '))
    expect(scrubSecrets(once.text)).toEqual({ text: once.text, removed: [] })
  })

  it.each([
    'Answers in Spanish.',
    'The tax spreadsheet is in Documents/2026/Taxes/QuarterlyEstimatesWorkbook2026Final.xlsx',
    'Prefers ConfigureRemoteBuildCache2026Edition over the old flag',
    'Note n_01jf3k5m7p9r2t4v6x8z0b2d4f was replaced',
    'Release commit 3f9a1c2e4b6d8f0a1c3e5b7d9f1a3c5e7b9d1f3a',
    'Session 6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b',
    'Docs at https://github.com/openwaggle/openwaggle/issues/622',
    'token_count=483 and tokens used: 1024',
    'Keeps passwords in 1Password, never in notes',
    'Uses the IMG_20260115_143022_HDR_Portrait_Mode naming for photos',
  ])('leaves ordinary text alone: %s', (text) => {
    expect(scrubSecrets(text)).toEqual({ text, removed: [] })
  })
})

describe('scrubNoteSecrets', () => {
  it('scrubs the details as well as the text', () => {
    const scrubbed = scrubNoteSecrets({
      text: 'Home router admin page is 192.168.1.1',
      details: `Admin login: password=hunter22hunter\nBackup key ${SECRETS.awsKey}`,
      load: 'on-demand',
    })
    expect(scrubbed.content).toEqual({
      text: 'Home router admin page is 192.168.1.1',
      details: 'Admin login: password=[REDACTED]\nBackup key [REDACTED_ACCESS_KEY]',
      load: 'on-demand',
    })
    expect(scrubbed.removed).toEqual(['access-key', 'labelled-credential'])
  })
})

describe('scrubNoteForSaving', () => {
  it('saves a note with secrets as its scrubbed text and says what was removed, by kind only', () => {
    const result = scrubNoteForSaving({
      text: `OpenAI key for side projects is ${SECRETS.openAiKey}`,
      details: 'Mail password=hunter22hunter',
    })
    expect(result).toEqual({
      ok: true,
      content: {
        text: 'OpenAI key for side projects is [REDACTED_API_KEY]',
        details: 'Mail password=[REDACTED]',
      },
      removed: ['api-key', 'labelled-credential'],
      notice: expect.stringContaining('an API key and a password or other credential'),
    })
    expect(JSON.stringify(result)).not.toMatch(/hunter22hunter|A1b2C3d4E5f6/u)
  })

  it('has no notice when nothing was removed', () => {
    expect(scrubNoteForSaving({ text: 'Answers in Spanish.' })).toEqual({
      ok: true,
      content: { text: 'Answers in Spanish.' },
      removed: [],
    })
  })

  it('refuses a note whose text is nothing but a secret', () => {
    const result = scrubNoteForSaving({ text: `${SECRETS.githubToken}.` })
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('a GitHub token') })
    expect(JSON.stringify(result)).not.toContain(SECRETS.githubToken)
  })
})
