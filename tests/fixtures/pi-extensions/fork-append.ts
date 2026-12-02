// A Pi extension that appends a `fork-probe` entry when a session starts from a fork.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

export default function (pi: ExtensionAPI) {
  pi.on('session_start', (event) => {
    if (event.reason === 'fork') pi.appendEntry('fork-probe', { seen: true })
  })
}
