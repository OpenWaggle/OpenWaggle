import { describe, expect, it } from 'vitest'
import { openUrlSchemeProblem } from '../internal/manifest-primitives.js'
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

function issuesFor(openUrlSchemes: unknown) {
  const result = validateExtensionManifest({ ...MANIFEST, openUrlSchemes })
  return result.success ? [] : result.issues
}

describe('openUrlSchemes: the schemes besides https a note link may open (Q53)', () => {
  it.each(['obsidian', 'zotero', 'x-devonthink-item', 'org.example+app', 'logseq'])(
    'lets an extension declare %s',
    (scheme) => {
      expect(openUrlSchemeProblem(scheme)).toBeNull()
      expect(issuesFor([scheme])).toEqual([])
    },
  )

  it('is optional, and its schemes come back as written', () => {
    expect(validateExtensionManifest(MANIFEST).success).toBe(true)
    expect(validateExtensionManifest({ ...MANIFEST, openUrlSchemes: ['obsidian'] })).toMatchObject({
      success: true,
      value: { openUrlSchemes: ['obsidian'] },
    })
  })

  it.each([
    'file',
    'javascript',
    'data',
    'vbscript',
    'about',
    'blob',
    'filesystem',
    'chrome',
    'chrome-extension',
    'devtools',
    'view-source',
    'ms-msdt',
    'search-ms',
    'http',
  ])('refuses %s even when declared, with a clear reason', (scheme) => {
    expect(openUrlSchemeProblem(scheme)).toBe(
      `OpenWaggle never opens ${scheme}: links for an extension.`,
    )
    expect(issuesFor([scheme])).toEqual([
      {
        path: 'openUrlSchemes.0',
        message: `OpenWaggle never opens ${scheme}: links for an extension.`,
      },
    ])
  })

  it('needs no declaration for https, and says so', () => {
    expect(issuesFor(['https'])).toEqual([
      { path: 'openUrlSchemes.0', message: 'https links open without being declared.' },
    ])
  })

  it.each(['openwaggle', 'openwaggle-extension', 'openwaggle-notebook'])(
    'refuses %s, which belongs to OpenWaggle',
    (scheme) => {
      expect(issuesFor([scheme])).toEqual([
        { path: 'openUrlSchemes.0', message: `${scheme}: belongs to OpenWaggle itself.` },
      ])
    },
  )

  it.each([
    'Obsidian',
    'obsidian:',
    'obsidian://',
    '1password',
    '',
    'my scheme',
    `a${'b'.repeat(32)}`,
  ])('refuses %j, which is not a lowercase scheme without the colon', (scheme) => {
    expect(issuesFor([scheme])).toHaveLength(1)
    expect(issuesFor([scheme])[0]?.path).toBe('openUrlSchemes.0')
  })

  it('refuses a scheme listed twice', () => {
    expect(issuesFor(['obsidian', 'obsidian'])).toEqual([
      { path: 'openUrlSchemes', message: 'Must not list the same scheme more than once.' },
    ])
  })
})
