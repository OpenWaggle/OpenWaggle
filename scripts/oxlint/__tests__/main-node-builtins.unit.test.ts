import { describe, expect, it } from 'vitest'
import openwagglePlugin from '../openwaggle-plugin.ts'
import { builtinModuleName, NODE_BUILTIN_OWNERS } from '../rules/main-node-builtins.ts'
import { lintWithRule } from './lint-rule.ts'

const RULE = 'openwaggle/main-node-builtins'

function lint(code: string, filename: string) {
  return lintWithRule(openwagglePlugin, RULE, code, filename)
}

describe('main node built-ins', () => {
  it('reports every form of a built-in reference in main code', () => {
    const sources = [
      "import fs from 'node:fs/promises'\nexport const value = fs\n",
      "import path from 'path'\nexport const value = path\n",
      "import type { Socket } from 'node:net'\nexport type Value = Socket\n",
      "export { spawn } from 'node:child_process'\n",
      "export * from 'node:http'\n",
      "export const load = () => import('node:stream')\n",
      "export type Server = import('node:http').Server\n",
      "export const fs = require('fs')\n",
      "export const fs = process.getBuiltinModule('node:fs')\n",
      "export const fs = process['getBuiltinModule']('node:fs')\n",
      "const { getBuiltinModule } = process\nexport const fs = getBuiltinModule('fs')\n",
      'export const fs = process.getBuiltinModule(`node:fs`)\n',
      "import { serve } from 'bun'\nexport const value = serve\n",
    ]
    for (const source of sources) {
      const messages = lint(source, 'src/main/services/example.ts')
      expect(messages, source).toHaveLength(1)
      expect(messages.at(0)?.message).toContain('Built-in module')
    }
  })

  it('refuses a built-in module named at run time, even inside an owner folder', () => {
    for (const source of [
      'const name = "fs"\nexport const fs = process.getBuiltinModule(name)\n',
      "export const load = (name: string) => process['getBuiltinModule'](`node:${name}`)\n",
    ]) {
      for (const filename of ['src/main/services/example.ts', 'src/main/adapters/platform/x.ts']) {
        const messages = lint(source, filename)
        expect(messages, `${filename}: ${source}`).toHaveLength(1)
        expect(messages.at(0)?.message).toContain('named at run time')
      }
    }
  })

  it('names the Effect service to use instead', () => {
    const [message] = lint("import { spawn } from 'node:child_process'\n", 'src/main/x.ts')
    expect(message?.message).toContain('ChildProcessSpawner from effect/process')
  })

  it('allows an owned module only inside its owner folder', () => {
    const source = "import os from 'node:os'\nexport const value = os\n"
    expect(lint(source, 'src/main/adapters/platform/platform-info.ts')).toEqual([])
    const [message] = lint(source, 'src/main/adapters/git/example.ts')
    expect(message?.message).toContain('use src/main/adapters/platform/platform-info.ts')
    // An owner allows its own modules, not every built-in.
    const fs = "import fs from 'node:fs'\nexport const value = fs\n"
    expect(lint(fs, 'src/main/adapters/platform/platform-info.ts')).toHaveLength(1)
  })

  it('leaves tests, test support, other processes and packages to their own rules', () => {
    const source = "import fs from 'node:fs'\nexport const value = fs\n"
    for (const filename of [
      'src/main/adapters/__tests__/example.unit.test.ts',
      'src/main/test-support/temporary-test-directory.ts',
      'src/main/adapters/__tests__/sqlite-test-support.ts',
      'src/shared/example.ts',
      'src/preload/example.ts',
      'scripts/example.ts',
    ]) {
      expect(lint(source, filename), filename).toEqual([])
    }
  })

  it('ignores packages whose names look like built-ins', () => {
    for (const specifier of ['undici', 'ws', 'effect/FileSystem', 'path-browserify']) {
      expect(builtinModuleName(specifier), specifier).toBeNull()
    }
    expect(builtinModuleName('node:fs/promises')).toBe('fs/promises')
    expect(builtinModuleName('worker_threads')).toBe('worker_threads')
  })

  it('lets process entries, and no adapter but the named owners, use fs, path and child_process', () => {
    const entry = 'src/main/adapters/process-entries/example-entry.ts'
    for (const specifier of ['node:fs', 'node:fs/promises', 'node:path', 'node:child_process']) {
      const source = `import value from '${specifier}'\nexport { value }\n`
      expect(lint(source, entry)).toEqual([])
      expect(lint(source, 'src/main/adapters/platform/example.ts')).toHaveLength(1)
    }
    expect(lint("import net from 'node:net'\nexport { net }\n", entry)).toHaveLength(1)
    const adapterOwners = NODE_BUILTIN_OWNERS.filter((owner) =>
      owner.modules.some((name) => ['fs', 'fs/promises', 'path'].includes(name)),
    ).flatMap((owner) => owner.owners)
    expect(new Set(adapterOwners)).toEqual(
      new Set([
        'src/main/adapters/process-entries/',
        'src/main/adapters/protected-files/',
        'src/main/adapters/pi-sync-hooks/',
        'src/main/adapters/file-watching/',
        'src/main/adapters/exit-writes/',
        'src/main/boot.ts',
        'src/main/boot/',
      ]),
    )
    // The security, watcher, exit-write and sync-hook owners hold file system modules only, never path.
    for (const folder of ['protected-files', 'file-watching', 'exit-writes', 'pi-sync-hooks']) {
      const owned = NODE_BUILTIN_OWNERS.filter((owner) =>
        owner.owners.includes(`src/main/adapters/${folder}/`),
      ).flatMap((owner) => owner.modules)
      expect(owned).not.toContain('path')
    }
    expect(
      lint(
        "import fs from 'node:fs/promises'\nexport { fs }\n",
        'src/main/adapters/file-watching/x.ts',
      ),
    ).toHaveLength(1)
    // Each of the three has its own reason, so none rides on the entries' shared one.
    const entryOwners = NODE_BUILTIN_OWNERS.filter((owner) =>
      owner.owners.includes('src/main/adapters/process-entries/'),
    )
    for (const modules of [['fs', 'fs/promises'], ['path'], ['child_process']]) {
      expect(
        entryOwners.filter((owner) => owner.modules.some((name) => modules.includes(name))),
      ).toEqual([expect.objectContaining({ modules })])
    }
  })

  it('gives every owner a reason and only folders or files under src/main', () => {
    for (const owner of NODE_BUILTIN_OWNERS) {
      expect(owner.reason.length).toBeGreaterThan(0)
      for (const folder of owner.owners) expect(folder).toMatch(/^src\/main\//u)
    }
  })
})
