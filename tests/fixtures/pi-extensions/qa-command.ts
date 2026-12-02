// A global Pi extension that registers the `qa-hello` command.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

export default function (pi: ExtensionAPI) {
  pi.registerCommand('qa-hello', { description: 'QA hello', handler: async () => undefined })
}
