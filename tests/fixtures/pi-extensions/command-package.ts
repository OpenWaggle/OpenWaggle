// A Pi package's extension: it registers the command named in the `.json` file beside it, and drops
// custom messages from the context. The tests install it under the package's `dist/extension.js`
// name, so it has no type syntax.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { command } = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.[jt]s$/u, '.json'), 'utf8'),
)

/**
 * Pi always passes its extension API and a context event; these defaults only give `pi` and the
 * event a type without type syntax.
 */
const UNUSED_EVENT = { messages: [{ role: '' }] }
const UNUSED_PI = {
  registerCommand: (_name = '', _command = { handler: async () => undefined }) => undefined,
  on: (_event = '', _handler = (_context = UNUSED_EVENT) => UNUSED_EVENT) => undefined,
}

export default function extension(pi = UNUSED_PI) {
  pi.registerCommand(String(command), { handler: async () => undefined })
  pi.on('context', (event = UNUSED_EVENT) => ({
    messages: event.messages.filter((message) => message.role !== 'custom'),
  }))
}
