import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ChangeRequestComposer } from '../ChangeRequestComposer'

/*
 * The inspector's comment, reply and edit field, which the pull request detail also draws. Each
 * test names the production line it was checked against.
 */

const WORDS = {
  label: 'Comment',
  placeholder: 'Leave a comment',
  submit: 'Comment',
  pending: 'Commenting…',
}

describe('ChangeRequestComposer', () => {
  // Checked against `readOnly={pending}` in ChangeRequestComposer.tsx.
  it('takes no typing while its write runs, so emptying it after loses nothing', async () => {
    let answer: (result: ChangeRequestWriteResult) => void = () => undefined
    const write = vi.fn(
      () => new Promise<ChangeRequestWriteResult>((resolve) => (answer = resolve)),
    )
    const onDone = vi.fn()
    render(<ChangeRequestComposer words={WORDS} write={write} onDone={onDone} />)
    const field = screen.getByRole('textbox', { name: 'Comment' })
    await userEvent.type(field, 'Ship it')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))

    expect(screen.getByRole('button', { name: 'Commenting…' })).toBeInTheDocument()
    expect(field).toHaveAttribute('readonly')
    await userEvent.type(field, ' now')
    expect(field).toHaveValue('Ship it')

    await act(async () => answer({ status: 'done', detail: null }))
    expect(write).toHaveBeenCalledWith('Ship it')
    expect(field).toHaveValue('')
    expect(field).not.toHaveAttribute('readonly')
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})
