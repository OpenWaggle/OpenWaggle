/**
 * The Node Host's composition root (ADR 0090): what `host-main.ts` loads, at startup or on first
 * use, must never reach Electron, the desktop shell's Electron bindings or the desktop UI. A Host
 * on Node has none of them, and one that reached them would fail only when that code first ran.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  displayName,
  importChain,
  MAIN_ROOT,
  staticImportGraph,
} from '../test-support/main-import-graph'

const IMPORT_SPECIFIER = /^import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gmu

const FORBIDDEN_MODULES: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'Electron', pattern: /^package:electron(?:\/|$)/u },
  { label: "Sentry's Electron SDK", pattern: /^package:@sentry\/electron/u },
  { label: 'the Electron adapters', pattern: /^src\/main\/adapters\/electron\//u },
  { label: 'the desktop shell bindings', pattern: /^src\/main\/desktop-shell\//u },
  { label: 'the desktop UI', pattern: /^src\/main\/desktop-ui\.ts$/u },
  // `openwaggle setup`, `uninstall` and `providers` run in the CLI's own process, never a Host's.
  // The walk follows import(), so a Host that reached them even on first use fails here; without
  // this row only main.startup.host-node.bytes would notice their bytes in host-main.js.
  { label: 'the server CLI commands', pattern: /^src\/main\/adapters\/server-cli\//u },
]

describe('the Node Host composition root (ADR 0090)', () => {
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

  it('installs the platform services before it imports anything else (ADR 0089)', () => {
    const source = readFileSync(path.join(MAIN_ROOT, 'host-main.ts'), 'utf8')
    const specifiers = [...source.matchAll(IMPORT_SPECIFIER)].map((found) => found[1])

    expect(specifiers[0]).toBe('./install-node-platform-services')
    expect(source).not.toMatch(/NodeServices\.layer/u)
  })

  // A Host systemd starts (ADR 0095) has no client that pointed Pi at its package for it, and
  // Pi reads its version from the nearest package.json when it loads: OpenWaggle's, in the bundle.
  it('points Pi at its own package and restores its temp folder before anything else loads', () => {
    const source = readFileSync(path.join(MAIN_ROOT, 'host-main.ts'), 'utf8')
    const specifiers = [...source.matchAll(IMPORT_SPECIFIER)].map((found) => found[1])

    expect(specifiers.slice(1, 3)).toEqual([
      './restore-host-temporary-directory',
      './apply-pi-package-directory',
    ])
  })

  it('installs its failure policy at load, before the Host or error reporting starts (ADR 0090)', () => {
    const source = readFileSync(path.join(MAIN_ROOT, 'host-main.ts'), 'utf8')
    const installed = source.search(/^installHostProcessFailurePolicy\(/mu)

    expect(installed).toBeGreaterThan(-1)
    expect(installed).toBeLessThan(source.indexOf('NodeRuntime.runMain('))
    expect(installed).toBeLessThan(source.indexOf('const nodeErrorReporting'))
  })
})
