import { describe, expect, it } from 'vitest'
import { piInteractivePlan } from '../vite/pi-interactive-plan'

/** A small dist shaped like Pi's: an index that re-exports its core and its terminal UI's modules. */
const INDEX = [
  'export { AgentSession } from "./core/agent-session.js";',
  'export { main } from "./main.js";',
  'export { InteractiveMode, runPrintMode } from "./modes/index.js";',
  'export { DynamicBorder, UserMessage } from "./modes/interactive/components/index.js";',
  'export { initTheme } from "./modes/interactive/theme/theme.js";',
].join('\n')

const DIST: Readonly<Record<string, string>> = {
  'index.js': INDEX,
  'core/agent-session.js':
    'import { theme } from "../modes/interactive/theme/theme.js"; import "./settings.js"; export class AgentSession {}',
  'core/settings.js': 'import lockfile from "proper-lockfile"; export const settings = lockfile;',
  'core/renderers.js':
    'import { DynamicBorder } from "../modes/interactive/components/dynamic-border.js"; export const border = DynamicBorder;',
  'modes/interactive/theme/theme.js':
    'import chalk from "chalk"; import "../../../core/renderers.js"; export const theme = chalk; export function initTheme() {}',
  'modes/interactive/components/dynamic-border.js': 'export class DynamicBorder {}',
  'main.js':
    'import { parse } from "./cli/args.js"; import { AgentSession } from "./core/agent-session.js"; import * as os from "node:os"; export function main() {}',
  'cli/args.js': 'export function parse() {}',
  'modes/index.js':
    'export { InteractiveMode } from "./interactive/interactive-mode.js"; export { runPrintMode } from "./print-mode.js";',
  'modes/print-mode.js': 'export * from "../core/settings.js"; export function runPrintMode() {}',
  'modes/interactive/interactive-mode.js':
    'import { Container } from "@scope/tui"; import { theme } from "./theme/theme.js"; export class InteractiveMode { load() { return import("./late.js") } read(file) { return import(file) } }',
  'modes/interactive/late.js': 'import mermaid from "mermaid"; export const late = mermaid;',
  'modes/interactive/components/index.js':
    'export { DynamicBorder } from "./dynamic-border.js"; export { UserMessage } from "./user-message.js";',
  'modes/interactive/components/user-message.js':
    'import { Container } from "@scope/tui"; export class UserMessage extends Container {}',
  'unreached.js': 'export const unreached = 1;',
}

function planOf(dist: Readonly<Record<string, string>>) {
  return piInteractivePlan((file) => {
    const source = dist[file]
    if (source === undefined) throw new Error(`No ${file} in the dist.`)
    return source
  })
}

describe("the plan of which Pi modules only Pi's terminal UI uses", () => {
  const plan = planOf(DIST)

  it("reads the index's re-exports of the terminal UI's modules, with where each statement is", () => {
    expect(plan.rootExports.map(({ file, names }) => ({ file, names }))).toEqual([
      { file: 'main.js', names: ['main'] },
      { file: 'modes/index.js', names: ['InteractiveMode', 'runPrintMode'] },
      { file: 'modes/interactive/components/index.js', names: ['DynamicBorder', 'UserMessage'] },
    ])
    expect(plan.rootExports.map(({ start, end }) => INDEX.slice(start, end))).toEqual(
      INDEX.split('\n').slice(1, 4),
    )
  })

  // A module the rest of the index reaches stays in the main bundle even when the terminal UI
  // imports it too: the theme, a component a core renderer uses, the settings.
  it('gives the module only what those re-exports alone reach, an `import()` of a literal included', () => {
    expect(plan.owned).toEqual([
      'cli/args.js',
      'main.js',
      'modes/index.js',
      'modes/interactive/components/index.js',
      'modes/interactive/components/user-message.js',
      'modes/interactive/interactive-mode.js',
      'modes/interactive/late.js',
      'modes/print-mode.js',
    ])
  })

  it('lists the modules the main bundle keeps that the module imports, however it imports them', () => {
    expect(plan.shared).toEqual([
      'core/agent-session.js',
      // Re-exported whole by an owned module.
      'core/settings.js',
      'modes/interactive/components/dynamic-border.js',
      'modes/interactive/theme/theme.js',
    ])
  })

  it('lists the packages and Node built-ins only the owned modules name', () => {
    expect(plan.imported).toEqual(['@scope/tui', 'mermaid', 'node:os'])
  })

  it.each([
    ['is missing', INDEX.replace('export { main } from "./main.js";', '')],
    ['is written twice', `${INDEX}\nexport { runPrintMode } from "./modes/index.js";`],
    ['renames an export', INDEX.replace('{ main }', '{ main as run }')],
    ['is a re-export of all', INDEX.replace('export { main } from', 'export * from')],
  ])("fails when the index's re-export of one of them %s", (_case, index) => {
    expect(() => planOf({ ...DIST, 'index.js': index })).toThrow(/re-exports/u)
  })
})
