/**
 * The standalone build's commands (ADR 0095): what `cli-main.ts` loads, at startup or on first
 * use, must never reach Electron, the desktop shell's Electron bindings or the desktop UI. A
 * server has none of them, and a command that reached them would fail only when that code ran.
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
]

describe("the standalone build's commands (ADR 0095)", () => {
  const graph = staticImportGraph(['cli-main.ts'], { followDynamicImports: true })

  it.each(FORBIDDEN_MODULES)('never load $label', ({ pattern }) => {
    const reached = [...graph.keys()].filter((file) => pattern.test(displayName(file)))
    expect(reached.map((file) => importChain(graph, file))).toEqual([])
  })

  it('walk every command group, through the entry it loads once its shell is bound', () => {
    for (const entry of [
      'node-command-entry.ts',
      'host-cli.ts',
      'status-cli.ts',
      'run-cli.ts',
      'sessions-cli-entry.ts',
      'access-cli-entry.ts',
      'mcp-cli-entry.ts',
      'adapters/server-cli/server-cli-api.ts',
    ]) {
      expect(graph.has(path.join(MAIN_ROOT, entry)), entry).toBe(true)
    }
  })

  it('install the platform services, the temp folder and Pi before anything else', () => {
    const source = readFileSync(path.join(MAIN_ROOT, 'cli-main.ts'), 'utf8')
    const specifiers = [...source.matchAll(IMPORT_SPECIFIER)].map((found) => found[1])

    expect(specifiers.slice(0, 3)).toEqual([
      './install-node-platform-services',
      './restore-host-temporary-directory',
      './apply-pi-package-directory',
    ])
  })
})
