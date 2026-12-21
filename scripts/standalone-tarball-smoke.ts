/**
 * Extracts a built standalone Linux Session Host tarball to a temporary directory outside the
 * repository, isolates PATH so neither system Node nor Electron is reachable, and verifies the
 * full CLI + Host lifecycle and native/lazy/resource runtime paths (ADR 0095).
 *
 * Dependency-free on purpose so CI and release `verify-installers` can run it on Bun or plain Node:
 *
 *   bun scripts/standalone-tarball-smoke.ts <path-to-tarball.tar.gz>
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/standalone-tarball-smoke.ts <tarball>
 */
import { type ChildProcess, execFile as execFileCallback, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  assertNoHostNodeOrElectronOnPath,
  createIsolatedSmokeEnvironment,
  readStandaloneMetadata,
  runBundledNodeRuntimeProbe,
  verifyTarballResources,
} from './standalone-tarball-probe.ts'
import { isInvokedDirectly } from './support/direct-invocation.ts'

const execFile = promisify(execFileCallback)

const FIRST_CLI_ARGUMENT = 2
const SERVICE_HOST_PROFILE_OWNED_EXIT_CODE = 75
const TAR_EXTRACT_TIMEOUT_MS = 180_000
const COMMAND_TIMEOUT_MS = 60_000
const STATUS_POLL_INTERVAL_MS = 250
const DEFAULT_SERVICE_HOLD_MS = 12_000
const STOP_TIMEOUT_MS = 30_000
const MAX_BUFFER_BYTES = 16 * 1024 * 1024

interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export interface TarballSmokeOptions {
  readonly serviceHoldMs?: number
  readonly skipRuntimeProbe?: boolean
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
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

function runLauncher(launcherPath: string, args: readonly string[], env: NodeJS.ProcessEnv) {
  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(launcherPath, [...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(`openwaggle ${args.join(' ')} timed out after ${String(COMMAND_TIMEOUT_MS)} ms.`),
      )
    }, COMMAND_TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code ?? -1, stdout, stderr })
    })
  })
}

async function expectLauncherSuccess(
  launcherPath: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) {
  const result = await runLauncher(launcherPath, args, env)
  if (result.exitCode !== 0) {
    throw new Error(
      `openwaggle ${args.join(' ')} exited with code ${String(result.exitCode)} (expected 0).\nstderr: ${result.stderr.trim()}`,
    )
  }
  return result.stdout
}

async function readHostState(launcherPath: string, env: NodeJS.ProcessEnv) {
  const stdout = await expectLauncherSuccess(launcherPath, ['status', '--json'], env)
  const parsed: unknown = JSON.parse(stdout)
  if (typeof parsed !== 'object' || parsed === null || !('result' in parsed)) {
    throw new Error(`Unexpected status --json output: ${stdout}`)
  }
  const { result } = parsed
  if (typeof result !== 'object' || result === null || !('host' in result)) {
    throw new Error(`Unexpected status --json result: ${stdout}`)
  }
  const { host } = result
  if (typeof host !== 'object' || host === null || !('state' in host)) {
    throw new Error(`Unexpected status --json host field: ${stdout}`)
  }
  const { state } = host
  if (typeof state !== 'string') {
    throw new Error(`Unexpected status --json host.state: ${stdout}`)
  }
  return state
}

async function waitForExit(child: ChildProcess, timeoutMs: number) {
  if (child.exitCode !== null) return child.exitCode
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Foreground host run did not exit within ${String(timeoutMs)} ms.`))
    }, timeoutMs)
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve(code ?? -1)
    })
  })
}

async function awaitForegroundRunning(
  launcherPath: string,
  env: NodeJS.ProcessEnv,
  child: ChildProcess,
) {
  const deadline = Date.now() + COMMAND_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Foreground openwaggle host run exited early with code ${String(child.exitCode)}.`,
      )
    }
    if ((await readHostState(launcherPath, env)) === 'running') return
    await sleep(STATUS_POLL_INTERVAL_MS)
  }
  throw new Error(
    `Foreground openwaggle host run did not become ready within ${String(COMMAND_TIMEOUT_MS)} ms.`,
  )
}

async function verifyForegroundHostRun(input: {
  readonly launcherPath: string
  readonly env: NodeJS.ProcessEnv
  readonly serviceHoldMs: number
}) {
  const child = spawn(input.launcherPath, ['host', 'run'], {
    env: input.env,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  try {
    await awaitForegroundRunning(input.launcherPath, input.env, child)
    if (input.serviceHoldMs > 0) await sleep(input.serviceHoldMs)
    if (
      child.exitCode !== null ||
      (await readHostState(input.launcherPath, input.env)) !== 'running'
    ) {
      throw new Error(
        `Foreground openwaggle host run stopped before SIGTERM.\nstderr: ${stderr.trim()}`,
      )
    }
    child.kill('SIGTERM')
    const exitCode = await waitForExit(child, STOP_TIMEOUT_MS)
    if (exitCode !== 0) {
      throw new Error(
        `Foreground openwaggle host run exited with code ${String(exitCode)} after SIGTERM (expected 0).\nstderr: ${stderr.trim()}`,
      )
    }
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await waitForExit(child, STOP_TIMEOUT_MS).catch(() => {
        child.kill('SIGKILL')
      })
    }
  }
}

export async function runStandaloneTarballSmoke(
  tarballPath: string,
  options: TarballSmokeOptions = {},
) {
  const serviceHoldMs = options.serviceHoldMs ?? DEFAULT_SERVICE_HOLD_MS
  const workDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-tarball-smoke-'))
  const extractDirectory = path.join(workDirectory, 'extracted')
  await fs.mkdir(extractDirectory, { recursive: true })
  let launcherPath: string | undefined
  let env: NodeJS.ProcessEnv | undefined

  try {
    const rootDirectory = await extractTarball(tarballPath, extractDirectory)
    const metadata = await readStandaloneMetadata(rootDirectory)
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
      await runBundledNodeRuntimeProbe({
        rootDirectory,
        expectedNodeVersion: metadata.nodeVersion,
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
  const [tarballPath, ...extra] = process.argv.slice(FIRST_CLI_ARGUMENT)
  if (tarballPath === undefined || extra.length > 0) {
    throw new Error('Usage: standalone-tarball-smoke.ts <path-to-tarball.tar.gz>')
  }
  const metadata = await runStandaloneTarballSmoke(tarballPath)
  console.log(
    `Verified standalone Linux ${metadata.arch} Host tarball (${metadata.version}, Node ${metadata.nodeVersion}, tier ${metadata.supportTier}): isolated PATH, CLI lifecycle, foreground SIGTERM, native addons, lazy modules, and docs.`,
  )
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
