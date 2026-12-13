// A Pi extension that writes `formatted\n` to the `file` in the `.json` file beside it when the
// agent ends, as a formatter run on agent_end would.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const values: unknown = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.ts$/u, '.json'), 'utf8'),
)
const file = typeof values === 'object' && values !== null ? Reflect.get(values, 'file') : undefined
if (typeof file !== 'string') throw new Error('format-on-end needs the file to write.')

export default function formatOnEnd(pi: ExtensionAPI) {
  pi.on('agent_end', () => {
    writeFileSync(file, 'formatted\n')
  })
}
