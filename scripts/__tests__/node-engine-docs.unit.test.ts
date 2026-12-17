import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const PACKAGE_JSON: unknown = JSON.parse(readFileSync('package.json', 'utf8'))

function engineNode(manifest: unknown) {
  if (typeof manifest !== 'object' || manifest === null || !('engines' in manifest)) return ''
  const { engines } = manifest
  if (typeof engines !== 'object' || engines === null || !('node' in engines)) return ''
  return typeof engines.node === 'string' ? engines.node : ''
}

// The lowest Node 24 the root package accepts, as "24.23" from ">=24.23.0 <25 || ...".
const lowest24 = /(?:^|\|\|\s*)>=(24\.\d+)\.\d+ <25/u.exec(engineNode(PACKAGE_JSON))?.[1]

describe('the Node 24 minimum the developer docs name', () => {
  it.each(['AGENTS.md', 'website/src/content/docs/developer-guide/building-from-source.md'])(
    '%s names the lowest Node 24 the root package.json accepts',
    (file) => {
      expect(lowest24).toBeDefined()
      expect(readFileSync(file, 'utf8')).toContain(
        `Node ${String(lowest24)} or later on the 24 line`,
      )
    },
  )
})
