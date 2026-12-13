// A Pi extension that uses Pi's terminal UI, whose modules a built app keeps in a file of its own
// beside the main bundle (src/main/adapters/pi/interactive/pi-interactive-module-file.ts).
// Importing them must not load that file; `terminal_ui_tool` reads them, and answers with what a
// component from that file (a user message) and one the main bundle keeps (a border) render with
// the theme both share. The Pi main bundle smoke loads it from a file inside a bundled session
// (scripts/support/pi-main-bundle-pi-interactive-smoke.ts).
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import {
  DynamicBorder,
  getMarkdownTheme,
  initTheme,
  InteractiveMode,
  main,
  UserMessageComponent,
} from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'

const MESSAGE_WIDTH = 40
const BORDER_WIDTH = 6

export default function terminalUiTool(pi: ExtensionAPI) {
  pi.registerTool({
    name: 'terminal_ui_tool',
    label: 'Terminal UI tool',
    description: 'Renders the text it is given as a user message.',
    parameters: Type.Object({ text: Type.String() }),
    execute: (_toolCallId: string, params) => {
      initTheme()
      const message = new UserMessageComponent(params.text, getMarkdownTheme())
      const border = new DynamicBorder((line) => line)
      const rendered = {
        message: message.render(MESSAGE_WIDTH).join('\n'),
        border: border.render(BORDER_WIDTH).join('\n'),
        runModes: [typeof InteractiveMode, typeof main],
      }
      return Promise.resolve({
        content: [{ type: 'text', text: JSON.stringify(rendered) }],
        details: {},
      })
    },
  })
}
