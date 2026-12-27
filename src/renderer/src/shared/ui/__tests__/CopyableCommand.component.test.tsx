import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CopyableCommand } from '../CopyableCommand'

const copyToClipboard = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { copyToClipboard } }))

describe('CopyableCommand', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    copyToClipboard.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('copies the command and confirms it briefly', () => {
    render(<CopyableCommand command="gh auth login" />)

    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(copyToClipboard).toHaveBeenCalledWith('gh auth login')
    expect(screen.getByRole('status')).toHaveTextContent('Copied')
    act(() => {
      vi.runAllTimers()
    })
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  // Failed against the code element's "truncate" in CopyableCommand.tsx, which cut the GitLab
  // sign-in command before `glab auth login` at 760, and then against its "break-all", which split
  // `gitlab.example.test` mid-word. Spaces come first; a word breaks only when it alone is wider
  // than the box (jsdom has no layout, so this reads the rule).
  it('wraps a long command at spaces instead of cutting it, the button beside its first line', () => {
    const command =
      'env -u GITLAB_TOKEN -u GITLAB_ACCESS_TOKEN -u GITLAB_PRIVATE_TOKEN glab auth login --hostname gitlab.example.test'
    render(<CopyableCommand command={command} />)

    const code = screen.getByText(command)
    expect(code).not.toHaveClass('truncate')
    expect(code).toHaveClass('whitespace-pre-wrap', 'wrap-anywhere')
    expect(code).not.toHaveClass('break-all')
    expect(code.parentElement).toHaveClass('items-start')
    expect(code.parentElement?.lastElementChild).toBe(
      screen.getByRole('button', { name: 'Copy command' }),
    )
  })

  it('says when copying failed', () => {
    copyToClipboard.mockImplementation(() => {
      throw new Error('Clipboard unavailable')
    })
    render(<CopyableCommand command="gh auth login" />)

    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(screen.getByRole('status')).toHaveTextContent('Copy failed')
  })
})
