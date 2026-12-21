import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makePiExtensionPackageFetcher } from '../../adapters/pi/pi-extension-package-fetcher'
import { installExtension, updateExtensions } from '../extension-install-service'
import {
  failure,
  GLOBAL_SCOPE,
  installTestLayer,
  packageFiles,
  pathExists,
  setupInstallTest,
  writeFiles,
} from './extension-install-test-support'

/**
 * npm and git installs through Pi's own package installer (issue #671), offline: npm is a script
 * that serves packages from a JSON registry beside it, and git clones a local bare repository that
 * `url.<base>.insteadOf` puts behind an https address.
 */

const FAKE_NPM = `
const fs = require('node:fs')
const path = require('node:path')
// After the script: \`-- npm <args>\` (Bun drops the \`--\`).
const given = process.argv.slice(2)
const args = given.slice(given.indexOf('npm') + 1)
fs.appendFileSync(path.join(__dirname, 'calls.log'), args.join(' ') + '\\n')
const [command, spec] = args
if (command !== 'install' || !spec) process.exit(0)
const prefix = args[args.indexOf('--prefix') + 1]
const registry = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry.json'), 'utf8'))
const at = spec.indexOf('@', 1)
const name = at < 0 ? spec : spec.slice(0, at)
const version = at < 0 ? registry[name].latest : spec.slice(at + 1)
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const root = path.join(prefix, 'node_modules', name)
for (const [relative, text] of Object.entries(registry[name].files[version])) write(path.join(root, relative), text)
write(path.join(root, 'package.json'), JSON.stringify({ name, version, repository: registry[name].repository }))
write(path.join(prefix, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\\n')
write(path.join(prefix, 'node_modules', '.package-lock.json'), '{}')
`

async function fakeNpm(directory: string, latest: string) {
  const npmDirectory = path.join(directory, 'fake-npm')
  await writeFiles(npmDirectory, { 'npm.cjs': FAKE_NPM })
  const writeRegistry = (version: string) =>
    fs.writeFile(
      path.join(npmDirectory, 'registry.json'),
      JSON.stringify({
        '@scope/vault': {
          latest: version,
          repository: { type: 'git', url: 'git+https://github.com/acme/vault.git' },
          files: Object.fromEntries(
            ['1.0.0', '1.1.0', '1.2.0'].map((each) => [
              each,
              packageFiles({ id: 'npm-vault', version: each }),
            ]),
          ),
        },
      }),
    )
  await writeRegistry(latest)
  return {
    npmCommand: [process.execPath, path.join(npmDirectory, 'npm.cjs'), '--', 'npm'],
    publish: writeRegistry,
    calls: async () =>
      (await fs.readFile(path.join(npmDirectory, 'calls.log'), 'utf8')).trim().split('\n'),
  }
}

function git(cwd: string, ...args: string[]) {
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
    cwd,
    stdio: 'ignore',
  })
}

/** `https://git.example.test/owner/vault`: a bare repository with tag v1.0.0 and 2.0.0 on main. */
async function gitRemote(directory: string) {
  const source = path.join(directory, 'git-source')
  await writeFiles(source, packageFiles({ id: 'git-vault', version: '1.0.0' }))
  git(source, 'init', '--quiet', '--initial-branch=main')
  git(source, 'add', '.')
  git(source, 'commit', '--quiet', '-m', 'v1')
  git(source, 'tag', 'v1.0.0')
  await writeFiles(source, packageFiles({ id: 'git-vault', version: '2.0.0' }))
  git(source, 'commit', '--quiet', '-am', 'v2')
  const remotes = path.join(directory, 'remotes')
  await fs.mkdir(path.join(remotes, 'owner'), { recursive: true })
  git(directory, 'clone', '--quiet', '--bare', source, path.join(remotes, 'owner', 'vault'))
  vi.stubEnv('GIT_CONFIG_COUNT', '1')
  vi.stubEnv('GIT_CONFIG_KEY_0', `url.${pathToFileURL(remotes).href}/.insteadOf`)
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://git.example.test/')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("extension installs through Pi's package installer", () => {
  it('installs a pinned npm version with its dependencies and keeps it on update', async () => {
    const context = await setupInstallTest('ow-extension-pi-')
    const npm = await fakeNpm(context.directory, '1.1.0')
    const layer = installTestLayer({
      ...context,
      fetcher: makePiExtensionPackageFetcher({ npmCommand: npm.npmCommand }),
    })

    const installed = await Effect.runPromise(
      Effect.provide(
        installExtension({ source: 'npm:@scope/vault@1.0.0', scope: GLOBAL_SCOPE }),
        layer,
      ),
    )
    await npm.publish('1.2.0')
    const updated = await Effect.runPromise(
      Effect.provide(updateExtensions({ scope: GLOBAL_SCOPE }), layer),
    )

    const packagePath = path.join(context.globalRootPath, 'npm-vault')
    expect(installed.extension).toMatchObject({
      id: 'npm-vault',
      version: '1.0.0',
      packagePath,
      source: { kind: 'npm', source: 'npm:@scope/vault@1.0.0', pinned: true },
      repository: 'https://github.com/acme/vault',
    })
    expect(await fs.readdir(path.join(packagePath, 'node_modules'))).toEqual(['left-pad'])
    expect(updated.extensions).toEqual([
      expect.objectContaining({ id: 'npm-vault', status: 'pinned', toVersion: '1.0.0' }),
    ])
    const calls = await npm.calls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^install @scope\/vault@1\.0\.0 --prefix .+ --legacy-peer-deps/)
  })

  it('moves an unpinned npm package to the latest version on update', async () => {
    const context = await setupInstallTest('ow-extension-pi-')
    const npm = await fakeNpm(context.directory, '1.1.0')
    const layer = installTestLayer({
      ...context,
      fetcher: makePiExtensionPackageFetcher({ npmCommand: npm.npmCommand }),
    })

    const installed = await Effect.runPromise(
      Effect.provide(installExtension({ source: 'npm:@scope/vault', scope: GLOBAL_SCOPE }), layer),
    )
    await npm.publish('1.2.0')
    const updated = await Effect.runPromise(
      Effect.provide(updateExtensions({ scope: GLOBAL_SCOPE, extensionId: 'npm-vault' }), layer),
    )

    expect(installed.extension.version).toBe('1.1.0')
    expect(updated.extensions).toEqual([
      expect.objectContaining({ status: 'updated', fromVersion: '1.1.0', toVersion: '1.2.0' }),
    ])
  })

  it('installs a git URL at its #ref tag, and an unpinned git source at the latest commit', async () => {
    const context = await setupInstallTest('ow-extension-pi-')
    await gitRemote(context.directory)
    const layer = installTestLayer({ ...context, fetcher: makePiExtensionPackageFetcher() })

    const pinned = await Effect.runPromise(
      Effect.provide(
        installExtension({
          source: 'https://git.example.test/owner/vault#v1.0.0',
          scope: GLOBAL_SCOPE,
        }),
        layer,
      ),
    )

    const packagePath = path.join(context.globalRootPath, 'git-vault')
    expect(pinned.extension).toMatchObject({
      id: 'git-vault',
      version: '1.0.0',
      source: {
        kind: 'git',
        source: 'https://git.example.test/owner/vault#v1.0.0',
        pinned: true,
      },
      // The clone URL, not package.json: a git extension lives where it was cloned from.
      repository: 'https://git.example.test/owner/vault',
    })
    expect(await pathExists(path.join(packagePath, '.git'))).toBe(false)

    const latest = await Effect.runPromise(
      Effect.provide(
        installExtension({ source: 'git:git.example.test/owner/vault', scope: GLOBAL_SCOPE }),
        layer,
      ),
    )
    expect(latest).toMatchObject({
      replaced: true,
      replacedVersion: '1.0.0',
      extension: { version: '2.0.0', source: { pinned: false } },
    })
  })

  it('names the source when Pi cannot fetch it', async () => {
    const context = await setupInstallTest('ow-extension-pi-')
    await gitRemote(context.directory)
    const layer = installTestLayer({ ...context, fetcher: makePiExtensionPackageFetcher() })

    await expect(
      Effect.runPromise(
        Effect.provide(
          installExtension({
            source: 'https://git.example.test/owner/missing#v1.0.0',
            scope: GLOBAL_SCOPE,
          }),
          layer,
        ),
      ),
    ).rejects.toThrow(
      /^Could not fetch git:https:\/\/git\.example\.test\/owner\/missing@v1\.0\.0: git clone/,
    )
    expect(await pathExists(context.globalRootPath)).toBe(false)
  })

  it('leaves a token in the URL out of the message when Pi cannot fetch it', async () => {
    const context = await setupInstallTest('ow-extension-pi-')
    await gitRemote(context.directory)
    const layer = installTestLayer({ ...context, fetcher: makePiExtensionPackageFetcher() })

    const message = await failure(
      Effect.runPromise(
        Effect.provide(
          installExtension({
            source: 'https://bot:ghp_secret@git.example.test/owner/missing#v1.0.0',
            scope: GLOBAL_SCOPE,
          }),
          layer,
        ),
      ),
    )

    expect(message).toMatch(
      /^Could not fetch git:https:\/\/git\.example\.test\/owner\/missing@v1\.0\.0: /,
    )
    expect(message).not.toContain('ghp_secret')
  })
})
