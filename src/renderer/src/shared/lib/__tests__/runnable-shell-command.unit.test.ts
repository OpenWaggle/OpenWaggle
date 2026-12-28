import { TERMINAL } from '@shared/constants/resource-limits'
import type { Element, Root } from 'hast'
import rehypeSanitize from 'rehype-sanitize'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { describe, expect, it } from 'vitest'
import { safeMarkdownSanitizeSchema } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import {
  extractRunnableShellCommand,
  hastPreCodeText,
  isClosedCodeFence,
} from '../runnable-shell-command'

const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkGfmParse)
  .use(remarkRehype)
  .use(rehypeSanitize, safeMarkdownSanitizeSchema)

function firstPreElement(markdown: string) {
  const tree: Root = markdownProcessor.runSync(markdownProcessor.parse(markdown))
  const queue = [...tree.children]
  while (queue.length > 0) {
    const current = queue.shift()
    if (current?.type !== 'element') continue
    if (current.tagName === 'pre') return current
    queue.push(...current.children)
  }
  return undefined
}

describe('extractRunnableShellCommand', () => {
  it.each([
    ['sh', 'echo hello\n', 'echo hello'],
    ['bash', '  git status --short  \n', 'git status --short'],
    ['zsh', 'bun run lint\n', 'bun run lint'],
    ['fish', 'set -gx FOO bar\n', 'set -gx FOO bar'],
    ['shell', 'ls -la\n', 'ls -la'],
    ['powershell', 'Get-ChildItem\n', 'Get-ChildItem'],
    ['pwsh', 'Write-Output ok\n', 'Write-Output ok'],
    ['BASH', 'echo upper\n', 'echo upper'],
  ])('accepts %s single-line fenced commands', (language, rawCode, expected) => {
    expect(extractRunnableShellCommand(language, rawCode)).toBe(expected)
  })

  it.each([
    ['non-shell language', 'typescript', 'console.log(1)\n'],
    ['console transcript language', 'console', '$ bun test\n'],
    ['terminal transcript language', 'terminal', 'bun test\n'],
    ['missing language', undefined, 'echo hello\n'],
    ['missing trailing newline', 'bash', 'echo hello'],
    ['empty body', 'bash', '\n'],
    ['whitespace only', 'bash', '   \n'],
    ['multi-line script', 'bash', 'echo one\necho two\n'],
    ['trailing blank line', 'bash', 'echo hello\n\n'],
    ['trailing line continuation', 'bash', 'echo hello\\\n'],
    ['PowerShell backtick line continuation', 'powershell', 'Write-Output `\n'],
    ['pwsh backtick line continuation', 'pwsh', 'Get-ChildItem `\n'],
    ['tab character (readline completion hazard)', 'bash', 'echo\thello\n'],
    ['ANSI escape sequence', 'bash', 'echo \x1b[31mred\x1b[0m\n'],
    ['bidi override format character', 'bash', 'echo safe \u202e#\n'],
    ['zero-width invisible format character', 'bash', 'echo \u200bhello\n'],
    ['Unicode line separator', 'bash', 'echo one\u2028echo two\n'],
    ['Unicode paragraph separator', 'bash', 'echo one\u2029echo two\n'],
    ['lone UTF-16 surrogate', 'bash', 'echo \uD800bad\n'],
    ['default-ignorable Hangul filler', 'bash', 'echo \u3164hidden\n'],
    ['carriage return injection', 'bash', 'echo one\recho two\n'],
    [
      'command exceeding terminal input byte cap',
      'bash',
      `${'a'.repeat(TERMINAL.MAX_INPUT_BYTES)}\n`,
    ],
  ])('rejects %s', (_label, language, rawCode) => {
    expect(extractRunnableShellCommand(language, rawCode)).toBeNull()
  })
})

describe('isClosedCodeFence', () => {
  it.each([
    ['backtick fence', '```bash\necho hello\n```'],
    ['tilde fence', '~~~bash\necho tilde\n~~~'],
    ['four-backtick fence', '````bash\necho four\n````'],
    ['longer closing fence', '```bash\necho longer\n`````'],
    ['blockquote fence', '> ```bash\n> echo quote\n> ```'],
    ['list-item fence', '- Command\n\n  ```bash\n  echo list\n  ```'],
    ['CRLF fence', '```bash\r\necho crlf\r\n```\r'],
  ])('accepts a closed %s', (_label, markdown) => {
    const pre = firstPreElement(markdown)
    expect(isClosedCodeFence(pre, markdown, hastPreCodeText(pre))).toBe(true)
  })

  it.each([
    ['unclosed backtick fence', '```bash\necho incomplete'],
    ['unclosed tilde fence', '~~~bash\necho incomplete'],
    ['too-short closing fence', '````bash\necho incomplete\n```'],
    ['mismatched fence character', '```bash\necho mismatch\n~~~'],
    ['blockquote depth mismatch on closing fence', '> ```bash\n> echo hi\n> > ```'],
    [
      'unclosed fence whose last body line is an indented backtick line',
      '```bash\necho hi\n    ```',
    ],
    ['indented code block', '    echo indented\n'],
    ['raw HTML pre/code', '<pre><code class="language-bash">echo html</code></pre>'],
  ])('rejects %s', (_label, markdown) => {
    const pre = firstPreElement(markdown)
    expect(isClosedCodeFence(pre, markdown, hastPreCodeText(pre))).toBe(false)
  })

  it('rejects a node without source offsets', () => {
    const pre: Element = { type: 'element', tagName: 'pre', properties: {}, children: [] }
    expect(isClosedCodeFence(pre, '```bash\necho hi\n```', 'echo hi\n')).toBe(false)
  })
})
