import { describe, expect, it } from 'vitest'
import {
  OPEN_URL_SCHEME,
  OPEN_URL_SCHEME_POLICY,
  openUrlSchemeProblem,
  partitionOpenUrlSchemes,
} from '../internal/open-url-scheme.js'
import { validateExtensionManifest } from '../validation'

const MANIFEST = {
  manifestVersion: 1,
  id: 'memory-notebook',
  name: 'Memory Notebook',
  version: '0.1.0',
  sdk: { openwaggle: '>=0.1.0 <0.2.0' },
  sourceFiles: ['src/index.ts'],
  builtArtifacts: ['dist/index.js'],
}

function validate(openUrlSchemes: unknown) {
  return validateExtensionManifest({ ...MANIFEST, openUrlSchemes })
}

function issuesFor(openUrlSchemes: unknown) {
  const result = validate(openUrlSchemes)
  return result.success ? [] : result.issues
}

describe('openUrlSchemes: the schemes besides https a note link may open (Q53, Q66)', () => {
  it.each(OPEN_URL_SCHEME_POLICY.ALLOWED)('opens %s, which is on the allow list', (scheme) => {
    expect(openUrlSchemeProblem(scheme)).toBeNull()
    expect(validate([scheme])).toEqual({
      success: true,
      value: { ...MANIFEST, openUrlSchemes: [scheme] },
    })
  })

  it('lists no scheme the refusals would refuse', () => {
    for (const scheme of OPEN_URL_SCHEME_POLICY.ALLOWED) {
      expect(OPEN_URL_SCHEME_POLICY.REFUSED).not.toContain(scheme)
      expect(
        OPEN_URL_SCHEME_POLICY.REFUSED_PREFIXES.some((prefix) => scheme.startsWith(prefix)),
      ).toBe(false)
    }
  })

  it('is optional', () => {
    expect(validateExtensionManifest(MANIFEST)).toEqual({ success: true, value: MANIFEST })
  })

  // Review round 2 (P3-5): the warning names the scheme once.
  it('keeps a manifest valid when a scheme is not on the list, and warns that it is ignored', () => {
    const result = validate(['obsidian', 'org.example+app', 'craft'])

    expect(result).toEqual({
      success: true,
      value: { ...MANIFEST, openUrlSchemes: ['obsidian', 'org.example+app', 'craft'] },
      warnings: [
        {
          path: 'openUrlSchemes.1',
          message:
            "Ignored org.example+app: it is not on OpenWaggle's list of apps whose links open or change a note.",
        },
        {
          path: 'openUrlSchemes.2',
          message:
            "Ignored craft: it is not on OpenWaggle's list of apps whose links open or change a note.",
        },
      ],
    })
    expect(partitionOpenUrlSchemes(['obsidian', 'org.example+app', 'craft']).opened).toEqual([
      'obsidian',
    ])
  })

  it.each([
    'file',
    'javascript',
    'data',
    'vbscript',
    'about',
    'blob',
    'filesystem',
    'devtools',
    'view-source',
    'search-ms',
    'http',
    'chrome',
    'chrome-extension',
    'ms-msdt',
    'ms-settings',
    'x-apple-systempreferences',
    'itms-apps',
    'microsoft-edge',
    'openwaggle',
    'openwaggle-notebook',
  ])('refuses %s with a warning, never an invalid manifest', (scheme) => {
    expect(openUrlSchemeProblem(scheme)).toBe('OpenWaggle never opens it for an extension.')
    expect(validate([scheme])).toMatchObject({
      success: true,
      warnings: [
        {
          path: 'openUrlSchemes.0',
          message: `Ignored ${scheme}: OpenWaggle never opens it for an extension.`,
        },
      ],
    })
  })

  it('needs no declaration for https, and says so', () => {
    expect(validate(['https'])).toMatchObject({
      success: true,
      warnings: [
        {
          path: 'openUrlSchemes.0',
          message: 'Ignored https: it opens without being declared.',
        },
      ],
    })
  })

  it.each([
    'Obsidian',
    'obsidian:',
    'obsidian://',
    '1password',
    '',
    'my scheme',
    `a${'b'.repeat(32)}`,
  ])('fails %j, which is not a lowercase scheme without the colon', (scheme) => {
    expect(issuesFor([scheme])).toHaveLength(1)
    expect(issuesFor([scheme])[0]?.path).toBe('openUrlSchemes.0')
  })

  it('fails a scheme listed twice', () => {
    expect(issuesFor(['obsidian', 'obsidian'])).toEqual([
      { path: 'openUrlSchemes', message: 'Must not list the same scheme more than once.' },
    ])
  })

  it(`fails more than ${OPEN_URL_SCHEME.MAX_ITEMS} schemes`, () => {
    const schemes = Array.from({ length: OPEN_URL_SCHEME.MAX_ITEMS + 1 }, (_, i) => `app${i}`)

    expect(issuesFor(schemes)).toHaveLength(1)
    expect(issuesFor(schemes.slice(1))).toEqual([])
  })
})
