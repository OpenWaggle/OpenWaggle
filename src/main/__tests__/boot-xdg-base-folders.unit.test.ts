import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it, vi } from 'vitest'

const electronAppReads = vi.hoisted(() => {
  const reads: string[] = []
  return reads
})

vi.mock('electron', () => ({
  app: new Proxy(
    {},
    {
      get: (_target, name) => {
        electronAppReads.push(String(name))
        return () => undefined
      },
    },
  ),
}))

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const BOOT = 'src/main/boot.ts'

/**
 * Each module the boot shim imports, as a literal import so the pre-push selector (ADR 0099)
 * runs this test when one of them changes.
 */
const BOOT_IMPORTS: Readonly<Record<string, () => Promise<unknown>>> = {
  './apply-build-identity': () => import('../apply-build-identity'),
  '@shared/build-identity-runtime': () => import('@shared/build-identity-runtime'),
  './adapters/platform/xdg-base-folder': () => import('../adapters/platform/xdg-base-folder'),
  './boot/main-compile-cache': () => import('../boot/main-compile-cache'),
  './boot/main-compile-cache-location': () => import('../boot/main-compile-cache-location'),
  './boot/session-host-prelaunch': () => import('../boot/session-host-prelaunch'),
  './boot-top-level-cli': () => import('../boot-top-level-cli'),
  './desktop-shell/boot-shell': () => import('../desktop-shell/boot-shell'),
}

function bootModule() {
  const file = path.join(ROOT, BOOT)
  return parseSync(file, readFileSync(file, 'utf8'))
}

/** The modules boot.ts loads when it runs, other than Node's: type-only imports are erased. */
function bootRuntimeImports() {
  return bootModule()
    .module.staticImports.filter(
      (entry) => entry.entries.length === 0 || entry.entries.some((item) => !item.isType),
    )
    .map((entry) => entry.moduleRequest.value)
    .filter((specifier) => !specifier.startsWith('node:'))
}

describe('the boot shim and XDG base folders (#712)', () => {
  // Electron caches each path the first time it resolves it, so an ignored XDG_CONFIG_HOME must be
  // gone before then. ES imports run before the shim's own statements, so they must resolve none.
  it('drops an ignored XDG base folder as its first statement', () => {
    const [first] = bootModule().program.body.filter(
      (statement) =>
        statement.type !== 'ImportDeclaration' && statement.type !== 'FunctionDeclaration',
    )
    const call = first?.type === 'ExpressionStatement' ? first.expression : undefined

    expect(call?.type === 'CallExpression' ? call.callee : undefined).toMatchObject({
      type: 'Identifier',
      name: 'dropIgnoredXdgBaseFolders',
    })
  })

  it('checks every module the boot shim imports', () => {
    expect(bootRuntimeImports().toSorted()).toEqual(Object.keys(BOOT_IMPORTS).toSorted())
  })

  it('imports nothing that asks Electron for a path when it loads', async () => {
    for (const load of Object.values(BOOT_IMPORTS)) await load()

    // A Dev build renames the app, which only changes the name Electron puts under appData.
    expect(electronAppReads.filter((name) => name !== 'setName')).toEqual([])
  })
})
