import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { holdsRowFocus } from '../pull-request-rows-focus'

/*
 * Which focus in the list a synced request's fold keeps (`useRowFocusKept`, ADR 0109): focus in a
 * row's list item, and nothing else in the list.
 */

function List() {
  return (
    <div>
      <ul>
        <li>
          <div>
            <Button
              variant="unstyled"
              data-pr-row=""
              data-url="https://github.com/acme/widgets/pull/7"
            >
              Row
            </Button>
            <Button variant="unstyled" data-pr-other-copy-of="">
              + SRC
            </Button>
            <div>
              <Button variant="unstyled">2 sessions</Button>
            </div>
          </div>
        </li>
      </ul>
      <div>
        <Button variant="unstyled">Retry</Button>
      </div>
      <Button variant="unstyled">Show more</Button>
    </div>
  )
}

describe('focus a fold keeps', () => {
  // Failed against pull-request-rows-focus.ts `holdsRowFocus` reading `closest('[data-pr-row]')`:
  // the "+" control and the Sessions line, in the row but outside its button, did not count.
  it.each([
    ['Row', true],
    ['+ SRC', true],
    ['2 sessions', true],
    ['Retry', false],
    ['Show more', false],
  ])("%s counts as the row's focus: %s", (name, held) => {
    render(<List />)

    expect(holdsRowFocus(screen.getByRole('button', { name }))).toBe(held)
  })
})
