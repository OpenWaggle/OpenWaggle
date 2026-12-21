import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertNoHostNodeOrElectronOnPath,
  createIsolatedSmokeEnvironment,
} from '../standalone-tarball-probe'
import { runStandaloneTarballSmoke } from '../standalone-tarball-smoke'

const execFile = promisify(execFileCallback)
const temporaryRoots: string[] = []

async function makeTempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryRoots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

async function buildFakeTarball(
  options: {
    readonly competingHostRunExit?: number
    readonly failOnHiveList?: boolean
    readonly stopMarkerPath?: string
    /** The state root directory the fake Host creates under XDG_CONFIG_HOME. */
    readonly profileName?: string
    /** Whether the fake launcher's foreground Host runs with --expose-gc (default true). */
    readonly exposeGc?: boolean
    /** Whether the tarball ships the extension list copy (default true). */
    readonly extensionList?: boolean
  } = {},
) {
  const staging = await makeTempDir('ow-fake-tarball-')
  const rootName = 'openwaggle-host-1.0.0-test-linux-x64'
  const rootDir = path.join(staging, rootName)
  await fs.mkdir(path.join(rootDir, 'bin'), { recursive: true })
  await fs.mkdir(path.join(rootDir, 'node', 'bin'), { recursive: true })
  await fs.mkdir(path.join(rootDir, 'app'), { recursive: true })
  await fs.mkdir(path.join(rootDir, 'openwaggle-docs'), { recursive: true })

  await fs.writeFile(
    path.join(rootDir, 'app', 'standalone.json'),
    JSON.stringify({
      kind: 'standalone-host',
      version: '1.0.0-test',
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '26.15.0',
      supportTier: 'supported',
      requiredPackages: ['better-sqlite3'],
    }),
  )
  // The shape scripts/installed-docs-generator.ts writes and the Host decodes.
  await fs.mkdir(path.join(rootDir, 'openwaggle-docs', 'topics'), { recursive: true })
  await fs.writeFile(path.join(rootDir, 'openwaggle-docs', 'topics', 'intro.md'), '# Intro\n')
  await fs.writeFile(
    path.join(rootDir, 'openwaggle-docs', 'index.json'),
    JSON.stringify({ schemaVersion: 1, topics: [{ bundlePath: 'topics/intro.md' }] }),
  )
  await fs.writeFile(path.join(rootDir, 'THIRD_PARTY_NOTICES.md'), 'GPL-3.0\n')
  if (options.extensionList !== false) {
    await fs.writeFile(
      path.join(rootDir, 'extensions-directory.json'),
      JSON.stringify({ formatVersion: 1, generatedAt: '2026-12-21T00:00:00Z', entries: [] }),
    )
  }

  const competingExit = options.competingHostRunExit ?? 75
  const stopMarkerLine =
    options.stopMarkerPath === undefined
      ? ''
      : `printf "stopped\\n" >> "${options.stopMarkerPath}"\n`
  const hiveListAction =
    options.failOnHiveList === true ? 'exit 1' : 'printf \'{"result":{"sessions":[]}}\\n\''

  const fakeLauncher = `#!/bin/sh
set -eu
PROFILE_DIR="$XDG_CONFIG_HOME/${options.profileName ?? 'openwaggle'}"
STATE_FILE="$PROFILE_DIR/fake-host-running"
case "$*" in
  "--version")
    printf "1.0.0-test\\n"
    ;;
  "status --json")
    if [ -f "$STATE_FILE" ]; then
      printf '{"result":{"version":"1.0.0-test","host":{"state":"running"}}}\\n'
    else
      printf '{"result":{"version":"1.0.0-test","host":{"state":"not-running"}}}\\n'
    fi
    ;;
  "host start --json")
    /bin/mkdir -p "$PROFILE_DIR"
    : > "$STATE_FILE"
    printf '{"result":{"started":true}}\\n'
    ;;
  "hive list --json")
    ${hiveListAction}
    ;;
  "host stop --wait --json")
    /bin/rm -f "$STATE_FILE"
    ${stopMarkerLine}
    printf '{"result":{"stopped":true}}\\n'
    ;;
  "host run")
    if [ -f "$STATE_FILE" ]; then
      exit ${String(competingExit)}
    fi
    /bin/mkdir -p "$PROFILE_DIR"
    : > "$STATE_FILE"
    export STATE_FILE
    # Like the real launcher, exec a process whose arguments carry the flag and the boot script.
    exec /bin/sh -c 'trap '\\''/bin/rm -f "$STATE_FILE"; exit 0'\\'' TERM INT
      while [ -f "$STATE_FILE" ]; do /bin/sleep 0.05; done' \
      ${options.exposeGc === false ? '' : '--expose-gc'} "\${0%/bin/openwaggle}/app/out/main/cli-boot.js" host run
    ;;
  *)
    printf "unexpected args: %s\\n" "$*" >&2
    exit 2
    ;;
esac
`
  const launcherPath = path.join(rootDir, 'bin', 'openwaggle')
  await fs.writeFile(launcherPath, fakeLauncher, 'utf8')
  await fs.chmod(launcherPath, 0o755)

  const tarballPath = path.join(staging, `${rootName}.tar.gz`)
  await execFile('tar', ['-czf', tarballPath, '-C', staging, rootName])
  return tarballPath
}

describe('standalone tarball smoke', () => {
  it('constructs an isolated PATH with no system node, electron, or bun', async () => {
    const work = await makeTempDir('ow-smoke-env-')
    const env = await createIsolatedSmokeEnvironment(work)
    await expect(assertNoHostNodeOrElectronOnPath(env)).resolves.toBeUndefined()
    expect(env.OPENWAGGLE_AGENT_RUN).toBeUndefined()
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('exercises the full CLI lifecycle and foreground SIGTERM against an extracted tarball', async () => {
    const tarballPath = await buildFakeTarball()
    const metadata = await runStandaloneTarballSmoke(tarballPath, {
      expectedChannel: 'stable',
      serviceHoldMs: 50,
      skipRuntimeProbe: true,
    })
    expect(metadata).toMatchObject({
      kind: 'standalone-host',
      version: '1.0.0-test',
      arch: 'x64',
      supportTier: 'supported',
    })
  })

  it('fails if host run beside a running Host does not exit 75 and still stops the Host in finally', async () => {
    const markerDir = await makeTempDir('ow-smoke-stop-')
    const stopMarkerPath = path.join(markerDir, 'stop.log')
    const tarballPath = await buildFakeTarball({
      competingHostRunExit: 1,
      stopMarkerPath,
    })

    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'stable',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).rejects.toThrow(/expected 75/u)

    const marker = await fs.readFile(stopMarkerPath, 'utf8')
    expect(marker).toContain('stopped')
  })

  it('refuses a release tarball whose bundle baked the dev channel, and still stops its Host', async () => {
    const markerDir = await makeTempDir('ow-smoke-channel-')
    const stopMarkerPath = path.join(markerDir, 'stop.log')
    const tarballPath = await buildFakeTarball({
      profileName: 'OpenWaggle Dev (local)',
      stopMarkerPath,
    })

    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'stable',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).rejects.toThrow(
      /Build channel is wrong: expected the stable build's "openwaggle" state root/u,
    )
    expect(await fs.readFile(stopMarkerPath, 'utf8')).toContain('stopped')

    // The same dev bundle passes when the caller says it built a dev bundle (ci.yml).
    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'dev',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).resolves.toMatchObject({ version: '1.0.0-test' })
  })

  it('refuses a tarball without the extension list the Host reads offline', async () => {
    const tarballPath = await buildFakeTarball({ extensionList: false })
    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'stable',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).rejects.toThrow(/The tarball has no extensions-directory\.json\./u)
  })

  it('refuses a launcher whose foreground Host runs without --expose-gc', async () => {
    const tarballPath = await buildFakeTarball({ exposeGc: false })
    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'stable',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).rejects.toThrow(/started Node without --expose-gc before its boot script/u)
  })

  it('stops a started Host in finally when an intermediate command fails', async () => {
    const markerDir = await makeTempDir('ow-smoke-cleanup-')
    const stopMarkerPath = path.join(markerDir, 'stop.log')
    const tarballPath = await buildFakeTarball({
      failOnHiveList: true,
      stopMarkerPath,
    })

    await expect(
      runStandaloneTarballSmoke(tarballPath, {
        expectedChannel: 'stable',
        serviceHoldMs: 50,
        skipRuntimeProbe: true,
      }),
    ).rejects.toThrow(/hive list/u)

    const marker = await fs.readFile(stopMarkerPath, 'utf8')
    expect(marker).toContain('stopped')
  })
})
