import { describe, expect, it } from 'vitest'
import { formatDisplayPath, formatDisplayPathsInText, workspaceRelativePath } from '../display-path'
import { formatDisplayPathsInMarkdown } from '../display-path-markdown'

const PROJECT_ROOT = '/Users/diego/Projects/OpenWaggle'
const WORKTREE_ROOT =
  '/Users/diego/.openwaggle/worktrees/OpenWaggle/01a04310-e5ba-72e4-847b-e12c7e355555'

describe('formatDisplayPath', () => {
  it('shows files relative to the active project', () => {
    expect(formatDisplayPath(`${PROJECT_ROOT}/src/main.ts`, [PROJECT_ROOT])).toBe('src/main.ts')
  })

  it('shows files relative to the active session worktree', () => {
    expect(
      formatDisplayPath(`${WORKTREE_ROOT}/.agents/skills/grill-me/SKILL.md`, [
        WORKTREE_ROOT,
        PROJECT_ROOT,
      ]),
    ).toBe('.agents/skills/grill-me/SKILL.md')
  })

  it('uses the most specific matching root', () => {
    expect(
      formatDisplayPath('/repo/packages/app/src/index.ts', ['/repo', '/repo/packages/app']),
    ).toBe('src/index.ts')
  })

  it('supports Windows paths without exposing the checkout root', () => {
    expect(
      formatDisplayPath('C:\\Users\\diego\\Projects\\OpenWaggle\\src\\main.ts', [
        'C:\\Users\\diego\\Projects\\OpenWaggle',
      ]),
    ).toBe('src/main.ts')
  })

  it('leaves already-relative and unrelated paths unchanged', () => {
    expect(formatDisplayPath('.agents/skills/review/SKILL.md', [PROJECT_ROOT])).toBe(
      '.agents/skills/review/SKILL.md',
    )
    expect(formatDisplayPath('/opt/external/tool.json', [PROJECT_ROOT])).toBe(
      '/opt/external/tool.json',
    )
  })

  it('represents the root itself without exposing it', () => {
    expect(formatDisplayPath(PROJECT_ROOT, [PROJECT_ROOT])).toBe('.')
  })

  it('recognizes OpenWaggle Session worktrees without an explicitly supplied root', () => {
    expect(formatDisplayPath(`${WORKTREE_ROOT}/src/main.ts`, [])).toBe('src/main.ts')
    expect(formatDisplayPath(WORKTREE_ROOT, [])).toBe('.')
  })

  it('recognizes unscoped Session worktrees whose project name contains spaces', () => {
    const root = '/Users/diego/.openwaggle/worktrees/My Project/session-a'

    expect(formatDisplayPath(`${root}/src/main.ts`, [])).toBe('src/main.ts')
    expect(formatDisplayPath(root, [])).toBe('.')
  })
})

describe('formatDisplayPathsInText', () => {
  it('shortens every active project and worktree path embedded in text', () => {
    const text = [
      `Read ${WORKTREE_ROOT}/.agents/skills/grill-me/SKILL.md`,
      `Then update ${PROJECT_ROOT}/docs/agents/design.md.`,
    ].join('\n')

    expect(formatDisplayPathsInText(text, [WORKTREE_ROOT, PROJECT_ROOT])).toBe(
      ['Read .agents/skills/grill-me/SKILL.md', 'Then update docs/agents/design.md.'].join('\n'),
    )
  })

  it('does not alter a path that only shares the root prefix', () => {
    expect(formatDisplayPathsInText(`${PROJECT_ROOT}-copy/file.ts`, [PROJECT_ROOT])).toBe(
      `${PROJECT_ROOT}-copy/file.ts`,
    )
  })

  it('does not rewrite a project-root suffix embedded in another path or URL', () => {
    const root = '/repo'
    const text = 'See /archive/repo/file and https://host/repo/file'

    expect(formatDisplayPathsInText(text, [root])).toBe(text)
  })

  it('still rewrites a project path after a human-readable label', () => {
    expect(formatDisplayPathsInText('Path: /repo/src/main.ts', ['/repo'])).toBe('Path: src/main.ts')
  })

  it('preserves unrelated backslashes in displayed command output', () => {
    const text = `regex \\d+ then C:\\Users\\diego\\Projects\\OpenWaggle\\src\\main.ts`
    expect(formatDisplayPathsInText(text, ['C:\\Users\\diego\\Projects\\OpenWaggle'])).toBe(
      'regex \\d+ then src\\main.ts',
    )
  })

  it('removes OpenWaggle Session worktree storage prefixes from unscoped UI text', () => {
    expect(formatDisplayPathsInText(`Could not read ${WORKTREE_ROOT}/src/main.ts`, [])).toBe(
      'Could not read src/main.ts',
    )
    expect(formatDisplayPathsInText(`Working directory: ${WORKTREE_ROOT}`, [])).toBe(
      'Working directory: .',
    )
  })

  it('removes an unscoped worktree prefix when the project name contains spaces', () => {
    const root = '/Users/diego/.openwaggle/worktrees/My Project/session-a'

    expect(formatDisplayPathsInText(`Could not read ${root}/src/main.ts`, [])).toBe(
      'Could not read src/main.ts',
    )
  })
})

describe('workspaceRelativePath', () => {
  const root = '/Users/me/.openwaggle/worktrees/app/abc'

  it('keeps relative paths that stay inside the working root', () => {
    expect(workspaceRelativePath('src/a.ts', root)).toBe('src/a.ts')
    expect(workspaceRelativePath('./src/a.ts', root)).toBe('src/a.ts')
    expect(workspaceRelativePath('src/x/../a.ts', root)).toBe('src/a.ts')
    expect(workspaceRelativePath('src\\win\\a.ts', root)).toBe('src/win/a.ts')
  })

  it('has no path without a working root, where the file view cannot open one', () => {
    expect(workspaceRelativePath('src/a.ts', null)).toBeNull()
  })

  it('has no path for URLs', () => {
    expect(workspaceRelativePath(`file://${root}/src/a.ts`, root)).toBeNull()
    expect(workspaceRelativePath('https://example.com/a.ts', root)).toBeNull()
  })

  it('drops the leading @ Pi strips from tool paths', () => {
    expect(workspaceRelativePath('@src/a.ts', root)).toBe('src/a.ts')
  })

  it('has no path for relative paths that climb out of the working root', () => {
    expect(workspaceRelativePath('../other/a.ts', root)).toBeNull()
    expect(workspaceRelativePath('src/../../etc/hosts', root)).toBeNull()
    expect(workspaceRelativePath('.', root)).toBeNull()
    expect(workspaceRelativePath('', root)).toBeNull()
  })

  it('has no path for home-relative paths, which only Pi can expand', () => {
    expect(workspaceRelativePath('~/.ssh/config', root)).toBeNull()
  })

  it('resolves absolute paths against the working root only', () => {
    expect(workspaceRelativePath(`${root}/src/a.ts`, root)).toBe('src/a.ts')
    expect(workspaceRelativePath(`${root}/src/../README.md`, root)).toBe('README.md')
    expect(workspaceRelativePath('/Users/me/projects/app/src/a.ts', root)).toBeNull()
    expect(workspaceRelativePath(`${root}/../../../etc/hosts`, root)).toBeNull()
    expect(workspaceRelativePath(root, root)).toBeNull()
  })

  it('compares Windows drive paths case-insensitively', () => {
    expect(workspaceRelativePath('c:\\Repo\\src\\A.ts', 'C:\\repo')).toBe('src/A.ts')
  })
})

describe('formatDisplayPathsInMarkdown container fences', () => {
  it.each([
    [
      'blockquote fence',
      'Read /repo/src/a.ts\n\n> ```bash\n> git -C /repo status\n> ```\n\nSee /repo/src/b.ts',
      'Read src/a.ts\n\n> ```bash\n> git -C /repo status\n> ```\n\nSee src/b.ts',
    ],
    [
      'inline list-item fence',
      '- ```bash\n  git -C /repo status\n  ```\n\nSee /repo/src/b.ts',
      '- ```bash\n  git -C /repo status\n  ```\n\nSee src/b.ts',
    ],
    [
      'four-space list-item fence',
      '10. Check /repo/src/a.ts:\n\n    ```bash\n    git -C /repo status\n    ```\n\nSee /repo/src/b.ts',
      '10. Check src/a.ts:\n\n    ```bash\n    git -C /repo status\n    ```\n\nSee src/b.ts',
    ],
    [
      'blockquote inside a four-space list item',
      '10. Check /repo/src/a.ts:\n\n    > ```bash\n    > git -C /repo status\n    > ```\n\nSee /repo/src/b.ts',
      '10. Check src/a.ts:\n\n    > ```bash\n    > git -C /repo status\n    > ```\n\nSee src/b.ts',
    ],
    [
      'top-level fence containing indented and list-marker backtick lines',
      '```markdown\n    ```\n- ```\n/repo/src/inside.ts\n```\n\nSee /repo/src/outside.ts',
      '```markdown\n    ```\n- ```\n/repo/src/inside.ts\n```\n\nSee src/outside.ts',
    ],
    [
      'tab-indented code line starting with triple backticks',
      'Intro /repo/src/a.ts\n\n\t```bash\n\t/repo/src/code.ts\n\nAfter /repo/src/b.ts',
      'Intro src/a.ts\n\n\t```bash\n\t/repo/src/code.ts\n\nAfter src/b.ts',
    ],
    [
      'ordered list inline fence closed at column 4',
      '10. ```bash\n    git -C /repo status\n    ```\n\nSee /repo/src/b.ts',
      '10. ```bash\n    git -C /repo status\n    ```\n\nSee src/b.ts',
    ],
    [
      'indented bullet inline fence closed at column 4',
      '  - ```bash\n    git -C /repo status\n    ```\n\nSee /repo/src/b.ts',
      '  - ```bash\n    git -C /repo status\n    ```\n\nSee src/b.ts',
    ],
    [
      'ordered list inline fence inside a blockquote',
      '> 10. ```bash\n>     git -C /repo status\n>     ```\n\nSee /repo/src/b.ts',
      '> 10. ```bash\n>     git -C /repo status\n>     ```\n\nSee src/b.ts',
    ],
    [
      'unclosed list fence terminated by dedented prose',
      '- ```bash\n  git -C /repo status\n/repo/src/outside.ts',
      '- ```bash\n  git -C /repo status\nsrc/outside.ts',
    ],
    [
      'unclosed list fence terminated by a top-level opening fence',
      '- ```bash\n  git -C /repo status\n```\n/repo/src/in-next.ts\n```\n/repo/src/after.ts',
      '- ```bash\n  git -C /repo status\n```\n/repo/src/in-next.ts\n```\nsrc/after.ts',
    ],
    [
      'indented code block inside a list item after a blank line',
      '- Check /repo/src/a.ts\n\n      /repo/src/code.ts\n\nAfter /repo/src/b.ts',
      '- Check src/a.ts\n\n      /repo/src/code.ts\n\nAfter src/b.ts',
    ],
    [
      'five-space indented code block starting on a list-marker line',
      '-     ```bash\n      /repo/src/code.ts\n\nAfter /repo/src/b.ts',
      '-     ```bash\n      /repo/src/code.ts\n\nAfter src/b.ts',
    ],
    [
      'nested bullet list returning to an outer list item fence',
      '- Outer\n  - Inner\n    - Deep\n    ```bash\n    git -C /repo status\n    ```\n\nSee /repo/src/b.ts',
      '- Outer\n  - Inner\n    - Deep\n    ```bash\n    git -C /repo status\n    ```\n\nSee src/b.ts',
    ],
    [
      'ordered item with nested bullet returning to an outer fence',
      '10. Outer\n    - Inner\n    ```bash\n    git -C /repo status\n    ```\n\nSee /repo/src/b.ts',
      '10. Outer\n    - Inner\n    ```bash\n    git -C /repo status\n    ```\n\nSee src/b.ts',
    ],
    [
      'blockquote interrupting a paragraph with an indented code block',
      'See /repo/src/a.ts\n>     /repo/src/code.ts\n\nAfter /repo/src/b.ts',
      'See src/a.ts\n>     /repo/src/code.ts\n\nAfter src/b.ts',
    ],
    [
      'inline code preserved alongside shortened prose and escaped backticks',
      'Run `/repo/src/a.ts` not \\`/repo/src/b.ts\\` or /repo/src/c.ts',
      'Run `/repo/src/a.ts` not \\`src/b.ts\\` or src/c.ts',
    ],
  ])(
    'preserves paths verbatim inside a %s while shortening surrounding prose',
    (_label, input, expected) => {
      expect(formatDisplayPathsInMarkdown(input, ['/repo'])).toBe(expected)
    },
  )
})
