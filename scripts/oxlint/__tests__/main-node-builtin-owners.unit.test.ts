import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtinModuleName, NODE_BUILTIN_OWNERS } from '../rules/main-node-builtins.ts'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const ADR = path.join(
  ROOT,
  'docs/adr/0083-the-main-process-runs-on-effect-platform-services-and-picks-its-runtime-at-the-composition-root.md',
)
const TEST_PATH = /\/__tests__\/|\/test-support\/|[.-]test-support\.tsx?$|\.test\.tsx?$/u
const SPECIFIER = /(?:from\s+|import\(\s*|require\(\s*)'([^']+)'/gu

/** The production TypeScript files of an owner: a file, or every file under a folder. */
function productionFiles(owner: string) {
  const absolute = path.join(ROOT, owner)
  if (!statSync(absolute).isDirectory()) return [absolute]
  return readdirSync(absolute, { recursive: true, encoding: 'utf8' })
    .map((name) => path.join(absolute, name))
    .filter((file) => /\.tsx?$/u.test(file) && !TEST_PATH.test(file.split(path.sep).join('/')))
}

/** The built-in modules the owner's production files import. */
function importedBuiltins(owners: readonly string[]) {
  const modules = new Set<string>()
  for (const file of owners.flatMap(productionFiles)) {
    for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      const name = builtinModuleName(match[1] ?? '')
      if (name !== null) modules.add(name)
    }
  }
  return modules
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

  it('is the allow-list ADR 0083 names, folder by folder', () => {
    const adr = readFileSync(ADR, 'utf8')
    for (const folder of new Set(NODE_BUILTIN_OWNERS.flatMap((owner) => owner.owners))) {
      expect(adr, folder).toContain(`\`${folder.replace(/\/$/u, '')}`)
    }
  })
})
