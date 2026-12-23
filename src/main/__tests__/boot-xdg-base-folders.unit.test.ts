import fs from 'node:fs/promises'
import path from 'node:path'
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

async function bootSource() {
  return fs.readFile(path.join(__dirname, '..', 'boot.ts'), 'utf8')
}

describe('the boot shim and XDG base folders (#712)', () => {
  // Electron caches each path the first time it resolves it, so an ignored XDG_CONFIG_HOME must be
  // gone before then. ES imports run before the shim's own statements, so they must resolve none.
  it('drops an ignored XDG base folder as its first statement', async () => {
    const statements = (await bootSource())
      .split('\n')
      .filter((line) => /^[a-z]/.test(line) && !/^(?:import|function|export)\b/.test(line))

    expect(statements[0]).toBe('dropIgnoredXdgBaseFolders(process.env, process.platform)')
  })

  it('imports nothing that asks Electron for a path when it loads', async () => {
    const imports = [
      ...(await bootSource()).matchAll(/^import (?!type )(?:[^'\n]+ from )?'([^']+)'/gmu),
    ]
      .map((match) => match[1] ?? '')
      .filter((specifier) => !specifier.startsWith('node:'))
    expect(imports).toContain('./apply-build-identity')

    for (const specifier of imports) {
      await import(specifier.startsWith('./') ? `../${specifier.slice(2)}` : specifier)
    }

    // A Dev build renames the app, which only changes the name Electron puts under appData.
    expect(electronAppReads.filter((name) => name !== 'setName')).toEqual([])
  })
})
