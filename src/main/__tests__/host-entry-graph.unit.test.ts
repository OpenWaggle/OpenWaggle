/**
 * The Node Host's composition root (ADR 0084): what `host-main.ts` loads, at startup or on first
 * use, must never reach Electron, the desktop shell's Electron bindings or the desktop UI. A Host
 * on Node has none of them, and one that reached them would fail only when that code first ran.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  displayName,
  importChain,
  MAIN_ROOT,
  staticImportGraph,
} from '../test-support/main-import-graph'

const FORBIDDEN_MODULES: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'Electron', pattern: /^package:electron(?:\/|$)/u },
  { label: "Sentry's Electron SDK", pattern: /^package:@sentry\/electron/u },
  { label: 'the Electron adapters', pattern: /^src\/main\/adapters\/electron\//u },
  { label: 'the desktop shell bindings', pattern: /^src\/main\/desktop-shell\//u },
  { label: 'the desktop UI', pattern: /^src\/main\/desktop-ui\.ts$/u },
]

describe('the Node Host composition root (ADR 0084)', () => {
  const graph = staticImportGraph(['host-main.ts'], { followDynamicImports: true })

  it.each(FORBIDDEN_MODULES)('never loads $label', ({ pattern }) => {
    const reached = [...graph.keys()].filter((file) => pattern.test(displayName(file)))
    expect(reached.map((file) => importChain(graph, file))).toEqual([])
  })

  it('walks the whole Host, through the runtime it loads once its shell is bound', () => {
    expect(graph.has(path.join(MAIN_ROOT, 'session-host-run.ts'))).toBe(true)
    expect(graph.has(path.join(MAIN_ROOT, 'runtime.ts'))).toBe(true)
    expect(graph.has(path.join(MAIN_ROOT, 'session-host/session-host-bootstrap.ts'))).toBe(true)
  })
})
