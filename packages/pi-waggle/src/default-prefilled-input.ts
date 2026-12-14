import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent'
import { Input, truncateToWidth } from '@earendil-works/pi-tui'

const KEEP_EXISTING_HELP = 'Existing value is prefilled. Edit it, or press Enter to keep it.'
const SUBMIT_HELP = 'enter submit  escape/ctrl+c cancel'

export async function promptPrefilledText(input: {
  readonly ctx: ExtensionCommandContext
  readonly title: string
  readonly currentValue: string
}) {
  if (!input.ctx.hasUI) return input.currentValue

  if (typeof input.ctx.ui.custom !== 'function') {
    const next = await input.ctx.ui.input(input.title, input.currentValue)
    if (next === undefined) return null
    const result: string | null = next.trim() || input.currentValue
    return result
  }

  const next = await input.ctx.ui.custom<string | null>((_tui, theme, keybindings, done) => {
    const textInput = new Input()
    // Since Pi 1.8.0 `setValue` puts the cursor after the value, so typing appends to it, and makes
    // the prefill one undo step, as Pi's own prefilled dialogs do. Tabs and other text stay exact.
    textInput.setValue(input.currentValue)

    return {
      get focused() {
        return textInput.focused
      },
      set focused(value: boolean) {
        textInput.focused = value
      },
      render(width: number) {
        return [
          truncateToWidth(theme.fg('accent', input.title), width),
          '',
          ...textInput.render(width),
          '',
          truncateToWidth(theme.fg('dim', KEEP_EXISTING_HELP), width),
          truncateToWidth(theme.fg('dim', SUBMIT_HELP), width),
        ]
      },
      handleInput(data: string) {
        if (keybindings.matches(data, 'tui.select.confirm') || data === '\n') {
          done(textInput.getValue())
          return
        }
        if (keybindings.matches(data, 'tui.select.cancel')) {
          done(null)
          return
        }
        textInput.handleInput(data)
      },
      invalidate() {
        textInput.invalidate()
      },
    }
  })

  if (next === null) return null
  const result: string | null = next.trim() || input.currentValue
  return result
}
