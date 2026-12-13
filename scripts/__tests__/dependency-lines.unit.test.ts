import { describe, expect, it } from 'vitest'
import { parseDependencyLines } from '../dependency-pins/lines'

function dependencies(...lines: string[]) {
  return ['# Dependencies', '', 'Intro.', '', '## Held', '', ...lines, '', 'After.'].join('\n')
}

describe('parseDependencyLines', () => {
  it('reads scoped and prerelease pins with their reasons and lines', () => {
    const result = parseDependencyLines(
      dependencies(
        '- `node-pty@1.1.0`. Held: patched. See `x`. Unblocked by: re-porting the patch.',
        '- `@xterm/xterm@6.1.0-beta.303`. Held: stable lacks a protocol. Unblocked by: a release',
      ),
    )
    expect(result.findings).toEqual([])
    expect(result.lines).toEqual([
      {
        package: 'node-pty',
        pin: '1.1.0',
        held: 'patched. See `x`',
        unblockedBy: 're-porting the patch',
        line: 7,
      },
      {
        package: '@xterm/xterm',
        pin: '6.1.0-beta.303',
        held: 'stable lacks a protocol',
        unblockedBy: 'a release',
        line: 8,
      },
    ])
  })

  it('reports duplicate and malformed pin lines, and keeps two versions of one package', () => {
    const result = parseDependencyLines(
      dependencies(
        '- `zod@4.6.5`. Held: nothing. Unblocked by: the batch.',
        '- `zod@4.6.5`. Held: again. Unblocked by: the batch.',
        '- `zod@4.6.4`. Held: an older copy. Unblocked by: the batch.',
        '- `ws@8.21.3`. Held: nothing.',
        '- `@scope`. Held: x. Unblocked by: y.',
        '- plain bullet without a pin',
      ),
    )
    expect(result.lines.map((entry) => `${entry.package}@${entry.pin}`)).toEqual([
      'zod@4.6.5',
      'zod@4.6.4',
    ])
    expect(result.findings).toEqual([
      { line: 8, kind: 'duplicate-line', message: '`zod@4.6.5` already has a line on line 7' },
      {
        line: 10,
        kind: 'bad-line',
        message: 'a pin line reads `- `name@version`. Held: <why>. Unblocked by: <what>.`',
      },
      {
        line: 11,
        kind: 'bad-line',
        message: 'a pin line reads `- `name@version`. Held: <why>. Unblocked by: <what>.`',
      },
    ])
  })

  it('reads a GitHub commit pin line, whose pin is the whole spec', () => {
    const NAME = '@openwaggle/web-access'
    const SPEC = 'github:OpenWaggle/web-access#40f52630c7c013a1b5784101681414d6d959f9ff'
    const result = parseDependencyLines(
      dependencies(`- \`${NAME}@${SPEC}\`. Held: OpenWaggle's fork. Unblocked by: an npm release.`),
    )
    expect(result.findings).toEqual([])
    expect(result.lines.map((entry) => [entry.package, entry.pin])).toEqual([[NAME, SPEC]])
  })
})
