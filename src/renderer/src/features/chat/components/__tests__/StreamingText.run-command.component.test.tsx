import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatDisplayPathProvider } from '../ChatDisplayPathContext'
import { type ChatRunShellCommand, ChatShellCommandProvider } from '../ChatShellCommandContext'
import { StreamingText } from '../StreamingText'

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: {
    highlight: vi.fn(async (input?: { source: string; language: string; theme: string }) => ({
      status: 'plain-text' as const,
      language: input?.language ?? 'text',
      theme: input?.theme ?? 'dark-plus',
      lines: (input?.source ?? '').split('\n').map((line: string) => [{ content: line }]),
      elapsedMs: 0,
    })),
  },
}))

function renderText(
  text: string,
  options: {
    readonly isStreaming?: boolean
    readonly onRunCommand?: ChatRunShellCommand | null
    readonly runnableShellCommands?: boolean
  } = {},
) {
  const onRunCommand = options.onRunCommand === undefined ? () => true : options.onRunCommand
  return render(
    <ChatDisplayPathProvider projectPath="/repo" worktreePath={null} workingPath="/repo">
      <ChatShellCommandProvider onRunCommand={onRunCommand}>
        <StreamingText
          text={text}
          isStreaming={options.isStreaming ?? false}
          runnableShellCommands={options.runnableShellCommands ?? true}
        />
      </ChatShellCommandProvider>
    </ChatDisplayPathProvider>,
  )
}

describe('StreamingText run in terminal action', () => {
  it('hides Run while streaming, then runs a settled single-line shell fence and shows Sent', () => {
    const onRunCommand = vi.fn(() => true)
    const markdown = '```bash\necho hello\n```'
    const view = renderText(markdown, { isStreaming: true, onRunCommand })
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()

    view.rerender(
      <ChatDisplayPathProvider projectPath="/repo" worktreePath={null} workingPath="/repo">
        <ChatShellCommandProvider onRunCommand={onRunCommand}>
          <StreamingText text={markdown} isStreaming={false} runnableShellCommands />
        </ChatShellCommandProvider>
      </ChatDisplayPathProvider>,
    )

    const button = screen.getByRole('button', { name: 'Run in terminal' })
    expect(button.closest('[data-copy-skip]')).not.toBeNull()
    fireEvent.click(button)
    expect(onRunCommand).toHaveBeenCalledExactlyOnceWith('echo hello')
    expect(button).toHaveTextContent('Sent')
  })

  it('does not show Sent feedback when the terminal runner refuses the command', () => {
    const onRunCommand = vi.fn(() => false)
    renderText('```sh\ngit status\n```', { onRunCommand })
    const button = screen.getByRole('button', { name: 'Run in terminal' })
    fireEvent.click(button)
    expect(onRunCommand).toHaveBeenCalledExactlyOnceWith('git status')
    expect(button).toHaveTextContent('Run')
  })

  it.each([
    ['tilde fence', '~~~zsh\nbun run lint\n~~~'],
    ['blockquote fence', '> ```sh\n> git diff --stat\n> ```'],
    ['four-backtick fence', '````bash\necho four\n````'],
    ['list-item fence', '- Check status\n\n  ```bash\n  git status\n  ```'],
    ['CRLF fence', '```pwsh\r\nGet-Location\r\n```\r'],
  ])('shows Run for a closed %s', (_label, markdown) => {
    renderText(markdown)
    expect(screen.getAllByRole('button', { name: 'Run in terminal' })).toHaveLength(1)
  })

  it.each([
    ['blockquote fence', '> ```bash\n> git -C /repo status\n> ```'],
    ['inline list-item fence', '- ```bash\n  git -C /repo status\n  ```'],
    ['four-space list-item fence', '10. Check:\n\n    ```bash\n    git -C /repo status\n    ```'],
  ])('executes paths verbatim inside a %s without display-path shortening', (_label, markdown) => {
    const onRunCommand = vi.fn(() => true)
    renderText(markdown, { onRunCommand })
    fireEvent.click(screen.getByRole('button', { name: 'Run in terminal' }))
    expect(onRunCommand).toHaveBeenCalledExactlyOnceWith('git -C /repo status')
  })

  it.each([
    ['multi-line bash block', '```bash\necho one\necho two\n```'],
    ['non-shell block', '```ts\nconst x = 1\n```'],
    ['empty shell block', '```bash\n\n```'],
    ['trailing blank line', '```bash\necho hello\n\n```'],
    ['trailing line continuation', '```bash\necho hello\\\n```'],
    ['bidi override character', '```bash\necho safe \u202e#\n```'],
    ['unclosed backtick fence', '```bash\necho incomplete'],
    ['unclosed tilde fence', '~~~bash\necho incomplete'],
    ['too-short closing fence', '````bash\necho incomplete\n```'],
    ['raw HTML pre/code', '<pre><code class="language-bash">echo html</code></pre>'],
  ])('omits Run for %s', (_label, markdown) => {
    renderText(markdown)
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
  })

  it('omits Run when runnableShellCommands is false or when no terminal runner is provided', () => {
    const first = renderText('```bash\necho hello\n```', { runnableShellCommands: false })
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
    first.unmount()

    renderText('```bash\necho hello\n```', { onRunCommand: null })
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull()
  })
})
