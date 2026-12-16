import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { temporaryVolumeIgnoresCase } from '../../../../utils/__tests__/case-insensitive-volume-test-support'
import { loadMcpbLauncher } from '../registry-mcpb-manifest'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  )
})

describe('MCPB entry point confinement', () => {
  // Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
  // the cache folder `Bundle` also `BUNDLE`.
  it.skipIf(!temporaryVolumeIgnoresCase())(
    'keeps an entry point inside the cache when a link spells the cache in another letter case',
    async () => {
      const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'openwaggle-mcpb-case-')))
      temporaryDirectories.push(directory)
      const root = path.join(directory, 'Bundle')
      await mkdir(path.join(root, 'real-server'), { recursive: true })
      await writeFile(path.join(root, 'real-server', 'index.js'), 'process.stdin.resume()\n')
      await symlink(path.join(directory, 'BUNDLE', 'real-server'), path.join(root, 'server'))
      await writeFile(
        path.join(root, 'manifest.json'),
        JSON.stringify({
          manifest_version: '0.3',
          name: 'letter-case',
          version: '1.0.0',
          description: 'Letter case test.',
          author: { name: 'OpenWaggle tests' },
          server: { type: 'node', entry_point: 'server/index.js' },
        }),
      )

      await expect(
        loadMcpbLauncher({ root, homeDir: '/test/home', platform: 'darwin' }),
      ).resolves.toMatchObject({ command: 'node' })
    },
  )
})
