import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PI_EXTENSION } from '../../../test-support/script-fixtures'
import {
  cleanupOpenWagglePiSessions,
  createOpenWagglePiSession,
} from './openwaggle-pi-session.test-support'

const directories: string[] = []

afterEach(async () => {
  await cleanupOpenWagglePiSessions()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

/** A local Pi package whose extension registers one command. */
function piPackage(name: string, command: string) {
  const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-pi-package-'))
  directories.push(root)
  mkdirSync(path.join(root, 'dist'))
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name, type: 'module', pi: { extensions: ['./dist/extension.js'] } }),
  )
  copyFileSync(PI_EXTENSION.commandPackage, path.join(root, 'dist', 'extension.js'))
  writeFileSync(path.join(root, 'dist', 'extension.json'), JSON.stringify({ command }))
  return root
}

describe('a Pi package the user installed', () => {
  it("is not loaded when it is pi-waggle, whose default extension would take over OpenWaggle's Waggle", async () => {
    const { session } = await createOpenWagglePiSession({
      piGlobalSettings: {
        packages: [
          piPackage('@openwaggle/pi-waggle', 'installed-waggle'),
          piPackage('some-other-package', 'other'),
        ],
      },
    })

    const commands = session.extensionRunner.getRegisteredCommands().map((command) => command.name)
    expect(commands).toContain('other')
    expect(commands).not.toContain('installed-waggle')
  })

  it('is not loaded when it is pi-web-access or its OpenWaggle fork, so web_search exists once', async () => {
    const { session } = await createOpenWagglePiSession({
      piGlobalSettings: {
        packages: [
          piPackage('pi-web-access', 'installed-web-access'),
          piPackage('@openwaggle/web-access', 'installed-fork'),
          piPackage('some-other-package', 'other'),
        ],
      },
    })

    const commands = session.extensionRunner.getRegisteredCommands().map((command) => command.name)
    expect(commands).toContain('other')
    expect(commands).not.toContain('installed-web-access')
    expect(commands).not.toContain('installed-fork')
    expect(session.getAllTools().filter((tool) => tool.name === 'web_search')).toHaveLength(1)
  })
})
