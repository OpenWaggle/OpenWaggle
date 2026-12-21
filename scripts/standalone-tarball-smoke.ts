/**
 * Extracts a built standalone Linux Session Host tarball to a temporary directory outside the
 * repository, isolates PATH so neither system Node nor Electron is reachable, and verifies the
 * full CLI + Host lifecycle and native/lazy/resource runtime paths (ADR 0095). The Host runs on
 * its default state root under an isolated HOME, so the smoke also checks the Build channel the
 * bundle baked: the one `--expect-channel` names (scripts/standalone-tarball-profile.ts).
 *
 * Dependency-free on purpose so CI and release `verify-installers` can run it on Bun or plain Node:
 *
 *   bun scripts/standalone-tarball-smoke.ts <path-to-tarball.tar.gz> --expect-channel <channel>
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/standalone-tarball-smoke.ts <tarball> --expect-channel <channel>
 */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  expectLauncherSuccess,
  readHostState,
  runLauncher,
  verifyForegroundHostRun,
} from './standalone-tarball-launcher.ts'
import {
  assertNoHostNodeOrElectronOnPath,
  createIsolatedSmokeEnvironment,
  readStandaloneMetadata,
  runTarballProbe,
  verifyTarballResources,
} from './standalone-tarball-probe.ts'
import {
  assertCompileCacheChannel,
  assertHostProfileChannel,
  assertMetadataChannel,
  parseTarballSmokeArgs,
  type SmokeBuildChannel,
} from './standalone-tarball-profile.ts'
import { isInvokedDirectly } from './support/direct-invocation.ts'

const execFile = promisify(execFileCallback)

const FIRST_CLI_ARGUMENT = 2
const SERVICE_HOST_PROFILE_OWNED_EXIT_CODE = 75
const TAR_EXTRACT_TIMEOUT_MS = 180_000
const DEFAULT_SERVICE_HOLD_MS = 12_000
const MAX_BUFFER_BYTES = 16 * 1024 * 1024

export interface TarballSmokeOptions {
  readonly expectedChannel: SmokeBuildChannel
  readonly serviceHoldMs?: number
  readonly skipRuntimeProbe?: boolean
}

async function extractTarball(tarballPath: string, destinationDirectory: string) {
  await execFile('tar', ['-xzf', path.resolve(tarballPath), '-C', destinationDirectory], {
    timeout: TAR_EXTRACT_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
  })
  const directories = (await fs.readdir(destinationDirectory, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory(),
  )
  const [rootEntry] = directories
  if (directories.length !== 1 || rootEntry === undefined) {
    throw new Error(
      `Expected ${tarballPath} to extract one top-level directory; found ${String(directories.length)}.`,
    )
  }
  return path.join(destinationDirectory, rootEntry.name)
}

export async function runStandaloneTarballSmoke(tarballPath: string, options: TarballSmokeOptions) {
  const serviceHoldMs = options.serviceHoldMs ?? DEFAULT_SERVICE_HOLD_MS
  const workDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-tarball-smoke-'))
  const extractDirectory = path.join(workDirectory, 'extracted')
  await fs.mkdir(extractDirectory, { recursive: true })
  let launcherPath: string | undefined
  let env: NodeJS.ProcessEnv | undefined

  try {
    const rootDirectory = await extractTarball(tarballPath, extractDirectory)
    const metadata = await readStandaloneMetadata(rootDirectory)
    assertMetadataChannel(metadata.buildChannel, options.expectedChannel)
    await verifyTarballResources(rootDirectory)

    env = await createIsolatedSmokeEnvironment(workDirectory)
    await assertNoHostNodeOrElectronOnPath(env)

    launcherPath = path.join(rootDirectory, 'bin', 'openwaggle')
    const symlinkDir = path.join(workDirectory, 'user-bin')
    await fs.mkdir(symlinkDir, { recursive: true })
    const symlinkLauncher = path.join(symlinkDir, 'openwaggle')
    await fs.symlink(path.relative(symlinkDir, launcherPath), symlinkLauncher)

    const version = (await expectLauncherSuccess(symlinkLauncher, ['--version'], env)).trim()
    if (version !== metadata.version) {
      throw new Error(
        `openwaggle --version reported ${JSON.stringify(version)}, expected ${JSON.stringify(metadata.version)}.`,
      )
    }
    if ((await readHostState(launcherPath, env)) !== 'not-running') {
      throw new Error('Fresh isolated profile unexpectedly reported a running Host.')
    }

    await expectLauncherSuccess(launcherPath, ['host', 'start', '--json'], env)
    if ((await readHostState(launcherPath, env)) !== 'running') {
      throw new Error('status --json did not report running after host start.')
    }
    await assertHostProfileChannel(env.XDG_CONFIG_HOME ?? '', options.expectedChannel)
    await assertCompileCacheChannel(env.XDG_CACHE_HOME ?? '', options.expectedChannel)
    const hiveListStdout = await expectLauncherSuccess(
      launcherPath,
      ['hive', 'list', '--json'],
      env,
    )
    JSON.parse(hiveListStdout)

    const competingHostRun = await runLauncher(launcherPath, ['host', 'run'], env)
    if (competingHostRun.exitCode !== SERVICE_HOST_PROFILE_OWNED_EXIT_CODE) {
      throw new Error(
        `openwaggle host run beside a running Host exited with code ${String(competingHostRun.exitCode)}; expected ${String(SERVICE_HOST_PROFILE_OWNED_EXIT_CODE)}.`,
      )
    }

    await expectLauncherSuccess(launcherPath, ['host', 'stop', '--wait', '--json'], env)
    if ((await readHostState(launcherPath, env)) !== 'not-running') {
      throw new Error('host stop --wait left the Host running.')
    }

    await verifyForegroundHostRun({ launcherPath, env, serviceHoldMs })
    if ((await readHostState(launcherPath, env)) !== 'not-running') {
      throw new Error('Foreground host run left the Host running after SIGTERM.')
    }

    if (options.skipRuntimeProbe !== true) {
      // Every required root resolves from app/, then the natives and a lazy module load.
      await runTarballProbe({
        executable: path.join(rootDirectory, 'node', 'bin', 'node'),
        mode: 'runtime',
        rootDirectory,
        expectedNodeVersion: metadata.nodeVersion,
        requiredPackages: metadata.requiredPackages,
        env,
      })
    }

    return metadata
  } finally {
    if (launcherPath !== undefined && env !== undefined) {
      await runLauncher(launcherPath, ['host', 'stop', '--wait', '--json'], env).catch(
        () => undefined,
      )
    }
    await fs.rm(workDirectory, { recursive: true, force: true })
  }
}

async function main() {
  const { tarballPath, expectedChannel } = parseTarballSmokeArgs(
    process.argv.slice(FIRST_CLI_ARGUMENT),
  )
  const metadata = await runStandaloneTarballSmoke(tarballPath, { expectedChannel })
  console.log(
    `Verified standalone Linux ${metadata.arch} Host tarball (${metadata.version}, ${expectedChannel} channel, Node ${metadata.nodeVersion}, tier ${metadata.supportTier}): isolated PATH and state root, CLI lifecycle, foreground SIGTERM, native addons, lazy modules, and docs.`,
  )
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
