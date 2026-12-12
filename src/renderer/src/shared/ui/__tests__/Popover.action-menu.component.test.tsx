import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Button } from '../Button'
import { Popover } from '../Popover'

function renderMenu(focusChecked?: boolean) {
  render(
    <Popover
      open
      role="menu"
      trigger={<Button variant="unstyled">Add</Button>}
      {...(focusChecked === undefined ? {} : { focusChecked })}
    >
      <Button variant="unstyled" role="menuitem">
        Attach files
      </Button>
      <Button variant="unstyled" role="menuitemcheckbox" aria-checked="true">
        Use MCP servers
      </Button>
    </Popover>,
  )
}

// The composer + menu opened on its one checked switch, its last item, and a short window scrolled
// the menu to its end, past Attach files.
it('opens an action menu on its first item, not on a checked switch', () => {
  renderMenu(false)

  expect(screen.getByRole('menuitem', { name: 'Attach files' })).toHaveFocus()
})

it('opens a choice menu on its checked item, as before', () => {
  renderMenu()

  expect(screen.getByRole('menuitemcheckbox', { name: 'Use MCP servers' })).toHaveFocus()
})
