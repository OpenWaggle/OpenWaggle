import { describe, expect, it } from 'vitest'
import { extractMarkdownFileLinkPaths } from '../markdown-hast'

describe('extractMarkdownFileLinkPaths', () => {
  it('extracts inline file links while skipping images and web links', () => {
    const markdown =
      'Update [SKILL.md](.agents/skills/ready/SKILL.md), ![shot](screen.png), [PR](https://github.com/a/b/pull/1), and [SKILL.md](OpenWaggle/ready/SKILL.md).'
    expect(extractMarkdownFileLinkPaths(markdown)).toEqual([
      '.agents/skills/ready/SKILL.md',
      'OpenWaggle/ready/SKILL.md',
    ])
  })

  it('extracts reference-style file links including definitions inside blockquotes and lists', () => {
    const markdown = [
      'Compare [SKILL.md][ready-skill], [SKILL.md][pr skill], [SKILL.md][quoted-skill], [SKILL.md][list-skill], [ready.ts][], and [AGENTS.md].',
      'Ignore ![img][ready-skill].',
      '',
      '[READY-SKILL]: .agents/skills/ready/SKILL.md "Ready skill"',
      '[pr   skill]: <.agents/skills/pr/SKILL.md>',
      '> [quoted-skill]: .agents/skills/quoted/SKILL.md',
      '- [list-skill]: .agents/skills/listed/SKILL.md',
      '[ready.ts]: scripts/pr/ready.ts#L42',
      '[agents.md]: AGENTS.md',
      '[unused-ref]: ignored/unused/SKILL.md',
    ].join('\n')

    expect(extractMarkdownFileLinkPaths(markdown)).toEqual([
      '.agents/skills/ready/SKILL.md',
      '.agents/skills/pr/SKILL.md',
      '.agents/skills/quoted/SKILL.md',
      '.agents/skills/listed/SKILL.md',
      'scripts/pr/ready.ts',
      'AGENTS.md',
    ])
  })

  it('ignores links and definitions inside fenced blocks and multiline inline code spans', () => {
    const markdown = [
      'Real [SKILL.md](.agents/skills/ready/SKILL.md) and unresolved [SKILL.md][code-def].',
      'Inline `[SKILL.md](ignored/inline/SKILL.md)` and multiline `start',
      '[code-def]: ignored/multiline-code/SKILL.md',
      'end` span.',
      '```md',
      '[SKILL.md](ignored/fenced/SKILL.md)',
      '[fenced-ref]: ignored/fenced-ref/SKILL.md',
      '```',
      '~~~markdown',
      '[SKILL.md](ignored/tilde/SKILL.md)',
      '~~~',
    ].join('\n')

    expect(extractMarkdownFileLinkPaths(markdown)).toEqual(['.agents/skills/ready/SKILL.md'])
  })

  it('handles adversarial unmatched backtick runs without stalling', () => {
    const backticks = Array.from({ length: 120 }, (_unused, index) => '`'.repeat(index + 1)).join(
      ' a ',
    )
    const markdown = `${backticks} [ready.ts](scripts/pr/ready.ts)`
    expect(extractMarkdownFileLinkPaths(markdown)).toEqual(['scripts/pr/ready.ts'])
  })
})
