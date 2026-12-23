import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('the boot shim and XDG base folders (#712)', () => {
  // Electron caches each path the first time it resolves it, so an ignored XDG_CONFIG_HOME must be
  // gone before then; the modules the shim imports first resolve none.
  it('drops an ignored XDG base folder before it runs anything else', async () => {
    const source = await fs.readFile(path.join(__dirname, '..', 'boot.ts'), 'utf8')
    const statements = source
      .split('\n')
      .filter((line) => /^[a-z]/.test(line) && !/^(?:import|function|export)\b/.test(line))

    expect(statements[0]).toBe('dropIgnoredXdgBaseFolders(process.env, process.platform)')
  })
})
