import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtinModuleName, NODE_BUILTIN_OWNERS } from '../rules/main-node-builtins.ts'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const ADR = path.join(
  ROOT,
  'docs/adr/0089-the-main-process-runs-on-effect-platform-services-and-picks-its-runtime-at-the-composition-root.md',
)
const TEST_PATH = /\/__tests__\/|\/test-support\/|[.-]test-support\.tsx?$|\.test\.tsx?$/u
const SPECIFIER = /(?:from\s+|import\(\s*|require\(\s*)'([^']+)'/gu
/** `getBuiltinModule('fs')`, through `process.`, `process['…']` or the function taken out of it. */
const GET_BUILTIN_MODULE =
  /getBuiltinModule'?\]?\(\s*(?:'([^']+)'|"([^"]+)"|`([^`$]+)`|([^)]*))\)/gu
/** An allow-list entry of ADR 0089: `- **<owner folders>**: <modules>.` */
const ADR_ENTRY = /^ {2}- \*\*(.+?)\*\*: ((?:`[^`]+`(?:, | and )?)+)/gmu
const BACKTICKED = /`([^`]+)`/gu

/** The production TypeScript files of an owner: a file, or every file under a folder. */
function productionFiles(owner: string) {
  const absolute = path.join(ROOT, owner)
  if (!statSync(absolute).isDirectory()) return [absolute]
  return readdirSync(absolute, { recursive: true, encoding: 'utf8' })
    .map((name) => path.join(absolute, name))
    .filter((file) => /\.tsx?$/u.test(file) && !TEST_PATH.test(file.split(path.sep).join('/')))
}

/**
 * The built-in modules the owner's production files import or take with `getBuiltinModule`; a
 * name worked out at run time is `computed`, which no allowance can cover.
 */
function importedBuiltins(owners: readonly string[]) {
  const modules = new Set<string>()
  for (const file of owners.flatMap(productionFiles)) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(SPECIFIER)) {
      const name = builtinModuleName(match[1] ?? '')
      if (name !== null) modules.add(name)
    }
    for (const match of source.matchAll(GET_BUILTIN_MODULE)) {
      const literal = match[1] ?? match[2] ?? match[3]
      const name = literal === undefined ? 'computed' : builtinModuleName(literal)
      if (name !== null) modules.add(name)
    }
  }
  return modules
}

/** ADR 0089's allow-list: each owner folder or file with the modules its entry names. */
function adrAllowList() {
  const adr = readFileSync(ADR, 'utf8')
  const allowed = new Map<string, Set<string>>()
  for (const [, owners = '', modules = ''] of adr.matchAll(ADR_ENTRY)) {
    const names = [...modules.matchAll(BACKTICKED)].map((match) => match[1] ?? '')
    for (const [, owner = ''] of owners.matchAll(BACKTICKED)) {
      allowed.set(owner.replace(/\/$/u, ''), new Set(names))
    }
  }
  return allowed
}

/** The table's modules for each owner folder or file, over all of its entries. */
function tableAllowList() {
  const allowed = new Map<string, Set<string>>()
  for (const owner of NODE_BUILTIN_OWNERS) {
    for (const folder of owner.owners) {
      const key = folder.replace(/\/$/u, '')
      const modules = allowed.get(key) ?? new Set<string>()
      for (const name of owner.modules) modules.add(name)
      allowed.set(key, modules)
    }
  }
  return allowed
}

describe('the Node built-in owner table', () => {
  it('allows each owner only the modules its production code imports', () => {
    for (const owner of NODE_BUILTIN_OWNERS) {
      const imported = importedBuiltins(owner.owners)
      for (const name of owner.modules) {
        expect(imported.has(name), `${owner.owners.join(', ')} ${name}`).toBe(true)
      }
    }
  })

  it('is the allow-list ADR 0089 names, module by module for each owner', () => {
    const adr = adrAllowList()
    const table = tableAllowList()
    const sorted = (map: Map<string, Set<string>>) =>
      Object.fromEntries([...map].map(([owner, modules]) => [owner, [...modules].sort()]))
    expect(sorted(adr)).toEqual(sorted(table))
  })

  it('reads a module taken with getBuiltinModule as an import, and a computed name as none', () => {
    const scan = (source: string) =>
      [...source.matchAll(GET_BUILTIN_MODULE)].map((match) => match[1] ?? match[2] ?? match[3])
    expect(
      scan(
        "process.getBuiltinModule('node:fs'); process['getBuiltinModule'](\"os\"); getBuiltinModule(`tty`)",
      ),
    ).toEqual(['node:fs', 'os', 'tty'])
    expect(scan('process.getBuiltinModule(name)')).toEqual([undefined])
  })
})
