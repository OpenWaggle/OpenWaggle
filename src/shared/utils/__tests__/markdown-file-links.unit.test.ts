import { describe, expect, it } from 'vitest'
import { resolveFileTypeIcon } from '../file-type-icon'
import {
  buildFileLinkParentSuffixByPath,
  extractMarkdownFileLinkPaths,
  formatFileLinkLabel,
  isMarkdownFileLinkLabel,
} from '../markdown-file-link-labels'
import { parseInlineCodeFilePath, parseMarkdownFileLink } from '../markdown-file-links'

describe('resolveFileTypeIcon', () => {
  it.each([
    ['scripts/pr/ready.ts', 'typescript'],
    ['scripts/pr/ready.ts:42', 'typescript'],
    ['src/app.test.tsx', 'typescript-test'],
    ['src/App.tsx', 'react'],
    ['src/legacy.spec.js', 'javascript-test'],
    ['.agents/skills/ready/SKILL.md', 'markdown'],
    ['AGENTS.md', 'agents'],
    ['README.md', 'markdown'],
    ['package.json', 'npm'],
    ['tsconfig.web.json', 'typescript'],
    ['oxlint.config.mts', 'oxc'],
    ['vitest.unit.config.ts', 'vitest'],
    ['bun.lock', 'bun'],
    ['Dockerfile', 'docker'],
    ['src/styles/globals.css', 'css'],
    ['.github/workflows/ci.yml', 'yml'],
    ['patches/', 'directory'],
    ['notes.unknownext', 'default'],
  ] as const)('maps %s to %s', (filePath, expected) => {
    expect(resolveFileTypeIcon(filePath)).toBe(expected)
  })
})

describe('parseMarkdownFileLink', () => {
  it.each([
    [
      'file:///Users/dev/repo/scripts/pr/ready.ts#L10-L20',
      { path: '/Users/dev/repo/scripts/pr/ready.ts', line: 10, endLine: 20 },
    ],
    ['file:///C:/repo/src/main.ts#L42C5', { path: 'C:/repo/src/main.ts', line: 42, column: 5 }],
    ['scripts/pr/ready.ts:42:8', { path: 'scripts/pr/ready.ts', line: 42, column: 8 }],
    ['.agents/skills/ready/SKILL.md', { path: '.agents/skills/ready/SKILL.md' }],
    ['./src/index.ts', { path: './src/index.ts' }],
    ['AGENTS.md', { path: 'AGENTS.md' }],
    ['patches/', { path: 'patches/', isDirectory: true }],
  ])('parses file link %s', (href, expected) => {
    expect(parseMarkdownFileLink(href)).toEqual(expected)
  })

  it.each([
    'https://github.com/OpenWaggle/OpenWaggle',
    'mailto:test@example.com',
    'javascript:alert(1)',
    'data:text/html,boom',
    'openwaggle://sessions/s1',
    '#heading',
    '//cdn.example.com/a.js',
    '/',
    'src/.../ready.ts',
  ])('rejects non-file href %s', (href) => {
    expect(parseMarkdownFileLink(href)).toBeNull()
  })
})

describe('parseInlineCodeFilePath', () => {
  it.each([
    ['scripts/pr/ready.ts', { path: 'scripts/pr/ready.ts' }],
    ['scripts/pr/ready.ts:42', { path: 'scripts/pr/ready.ts', line: 42 }],
    ['ready.ts:42', { path: 'ready.ts', line: 42 }],
    ['/Users/dev/repo/src/main.ts', { path: '/Users/dev/repo/src/main.ts' }],
    ['./Dockerfile', { path: './Dockerfile' }],
  ])('detects file path in inline code %s', (code, expected) => {
    expect(parseInlineCodeFilePath(code)).toEqual(expected)
  })

  it.each([
    'text-2xs',
    'github/main',
    'reviewer.md',
    'AGENTS.md',
    'src/renderer/src/features/**/components/**',
    'example.com:8080',
    '127.0.0.1:5173',
    'openwaggle://sessions/s1',
    '$HOME/.zshrc',
    'bun run check',
  ])('keeps non-file inline code %s as plain code', (code) => {
    expect(parseInlineCodeFilePath(code)).toBeNull()
  })
})

describe('file link disambiguation and labeling', () => {
  it('adds shortest parent folder suffixes when basenames collide', () => {
    const paths = [
      '.agents/skills/ready/SKILL.md',
      'OpenWaggle/ready/SKILL.md',
      'scripts/pr/ready.ts',
    ]
    const suffixes = buildFileLinkParentSuffixByPath(paths)

    expect(formatFileLinkLabel({ path: '.agents/skills/ready/SKILL.md' }, suffixes)).toBe(
      'SKILL.md · skills/ready',
    )
    expect(formatFileLinkLabel({ path: 'OpenWaggle/ready/SKILL.md' }, suffixes)).toBe(
      'SKILL.md · OpenWaggle/ready',
    )
    expect(formatFileLinkLabel({ path: 'scripts/pr/ready.ts', line: 42 }, suffixes)).toBe(
      'ready.ts · L42',
    )
  })

  it('distinguishes path labels from custom prose labels', () => {
    const destination = { path: 'scripts/pr/ready.ts', line: 42 }
    expect(isMarkdownFileLinkLabel('ready.ts', destination)).toBe(true)
    expect(isMarkdownFileLinkLabel('scripts/pr/ready.ts:42', destination)).toBe(true)
    expect(isMarkdownFileLinkLabel('the ready gate', destination)).toBe(false)
  })

  it('extracts file link paths from markdown while skipping images and web links', () => {
    const markdown =
      'Update [SKILL.md](.agents/skills/ready/SKILL.md), ![shot](screen.png), [PR](https://github.com/a/b/pull/1), and [SKILL.md](OpenWaggle/ready/SKILL.md).'
    expect(extractMarkdownFileLinkPaths(markdown)).toEqual([
      '.agents/skills/ready/SKILL.md',
      'OpenWaggle/ready/SKILL.md',
    ])
  })

  it('extracts reference-style file links (full, collapsed, shortcut) and ignores code examples', () => {
    const markdown = [
      'Compare [SKILL.md][ready-skill], [SKILL.md][pr skill], [ready.ts][], and [AGENTS.md].',
      'Ignore ![img][ready-skill], inline `[SKILL.md](ignored/inline/SKILL.md)`, and fenced examples:',
      '```md',
      '[SKILL.md](ignored/fenced/SKILL.md)',
      '[fenced-ref]: ignored/fenced-ref/SKILL.md',
      '```',
      '~~~markdown',
      '[SKILL.md](ignored/tilde/SKILL.md)',
      '~~~',
      '',
      '[READY-SKILL]: .agents/skills/ready/SKILL.md "Ready skill"',
      '[pr   skill]: <.agents/skills/pr/SKILL.md>',
      '[ready.ts]: scripts/pr/ready.ts#L42',
      '[agents.md]: AGENTS.md',
      '[unused-ref]: ignored/unused/SKILL.md',
    ].join('\n')

    expect(extractMarkdownFileLinkPaths(markdown)).toEqual([
      '.agents/skills/ready/SKILL.md',
      '.agents/skills/pr/SKILL.md',
      'scripts/pr/ready.ts',
      'AGENTS.md',
    ])
  })
})
