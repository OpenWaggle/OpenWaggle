/**
 * Ubuntu CI install smoke for the standalone Linux Session Host (ADR 0095): serves the freshly
 * built tarball and its SHA256SUMS.txt over loopback HTTP, proves `scripts/install.sh --server`
 * fails closed on a bad checksum without installing anything, installs cleanly into an isolated
 * HOME/XDG with `--yes --no-service`, exercises `openwaggle --version`, `providers list --json`,
 * `host start` / `host stop --wait`, `setup` with its systemd probe answered by a stub
 * `systemctl`, and `uninstall --yes --json`.
 *
 * Usage: bun scripts/standalone-install-smoke.ts <path-to-openwaggle-host-tarball.tar.gz>
 */
import { execFile as execFileCallback } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { runWhenInvokedDirectly } from './support/direct-invocation.ts'

const execFile = promisify(execFileCallback)
const COMMAND_TIMEOUT_MS = 120_000
const CLEANUP_STOP_TIMEOUT_MS = 15_000
const BYTES_PER_KIB = 1024
const MAX_BUFFER_MIB = 10
const MAX_OUTPUT_BUFFER_BYTES = MAX_BUFFER_MIB * BYTES_PER_KIB * BYTES_PER_KIB
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const SHA256_HEX_LENGTH = 64
const TARBALL_NAME_PATTERN = /^openwaggle-host-(.+)-linux-(x64|arm64)\.tar\.gz$/u
const TAMPERED_SHA256 = '0'.repeat(SHA256_HEX_LENGTH)
const EXPECTED_ARGS_INDEX = 2
const EXECUTABLE_MODE = 0o755
const SYSTEMD_RUNTIME_DIRECTORY = '/run/systemd/system'
const SYSTEMCTL_PROBE_ARGUMENTS = '--user show-environment'
const SYSTEMCTL_LOG_VARIABLE = 'OPENWAGGLE_SMOKE_SYSTEMCTL_LOG'
/** Records its arguments and answers as `systemctl --user` does without a user bus. */
const SYSTEMCTL_STUB = `#!/bin/sh
printf '%s\\n' "$*" >> "$${SYSTEMCTL_LOG_VARIABLE}"
echo 'Failed to connect to bus: No medium found' >&2
exit 1
`

export interface ParsedTarballName {
  readonly fileName: string
  readonly version: string
  readonly arch: 'x64' | 'arm64'
}

export function parseTarballName(tarballPath: string) {
  const fileName = path.basename(tarballPath)
  const matched = TARBALL_NAME_PATTERN.exec(fileName)
  const [, version, arch] = matched ?? []
  if (!version || (arch !== 'x64' && arch !== 'arm64')) {
    throw new Error(`Unexpected standalone Host tarball name: ${fileName}`)
  }
  return { fileName, version, arch } satisfies ParsedTarballName
}

function tcpPortOf(server: http.Server) {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Loopback release server has no TCP address.')
  }
  return address.port
}

async function pathExists(filePath: string) {
  return fs.access(filePath).then(
    () => true,
    () => false,
  )
}

async function runChecked(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  expectSuccess: boolean,
) {
  try {
    const result = await execFile(command, [...args], {
      env,
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BUFFER_BYTES,
    })
    if (!expectSuccess) {
      throw new Error(`Expected ${command} ${args.join(' ')} to fail, but it exited 0.`)
    }
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (!expectSuccess && typeof error === 'object' && error !== null && 'code' in error) {
      const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
      const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
      return { exitCode: Number(error.code) || 1, stdout, stderr }
    }
    throw error
  }
}

function isolatedEnv(root: string, releaseApiUrl: string) {
  const home = path.join(root, 'home')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    TMPDIR: path.join(root, 'tmp'),
    CI: '1',
    DO_NOT_TRACK: '1',
    OPENWAGGLE_RELEASE_API_URL: releaseApiUrl,
  }
  return env
}

/** A command's `--json` stdout, parsed; a failure names the command and shows what it printed. */
function parseCommandJson(command: string, stdout: string) {
  try {
    const parsed: unknown = JSON.parse(stdout)
    return parsed
  } catch {
    throw new Error(`openwaggle ${command} --json printed no JSON: ${stdout}`)
  }
}

/** Whether `openwaggle providers list --json` answered with its envelope and some providers. */
export function assertProvidersEnvelope(stdout: string) {
  const parsed = parseCommandJson('providers list', stdout)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Reflect.get(parsed, 'command') !== 'providers list'
  ) {
    throw new Error(`Unexpected providers list --json output: ${stdout}`)
  }
  const result: unknown = Reflect.get(parsed, 'result')
  const providers: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'providers') : null
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new Error(`providers list --json returned no providers: ${stdout}`)
  }
}

/**
 * Whether `openwaggle setup --json` ran its systemd probe through the built bundle's process runner
 * (`ServerSystem.exec`): the stub `systemctl` logged the probe's arguments, and setup reported the
 * user manager unavailable from its failing answer. A missing Effect function once broke every
 * such call only in the built output (#719).
 */
export function assertSetupProbedSystemd(stdout: string, systemctlCalls: string) {
  if (!systemctlCalls.includes(SYSTEMCTL_PROBE_ARGUMENTS)) {
    throw new Error(
      `openwaggle setup never ran systemctl ${SYSTEMCTL_PROBE_ARGUMENTS}; it logged: ${systemctlCalls || 'nothing'}`,
    )
  }
  const parsed = parseCommandJson('setup', stdout)
  const result: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'result') : null
  const service: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'service') : null
  if (service !== 'unavailable') {
    throw new Error(`Expected openwaggle setup to report service 'unavailable': ${stdout}`)
  }
}

/** Runs `openwaggle setup` with a service, its `systemctl` a stub that has no user bus. */
async function smokeSetupServiceProbe(cliShim: string, scratch: string, env: NodeJS.ProcessEnv) {
  if (!(await pathExists(SYSTEMD_RUNTIME_DIRECTORY))) {
    throw new Error(
      `The setup step needs a machine booted with systemd (${SYSTEMD_RUNTIME_DIRECTORY}), where setup probes the user manager.`,
    )
  }
  const stubDirectory = path.join(scratch, 'systemctl-stub')
  await fs.mkdir(stubDirectory, { recursive: true })
  await fs.writeFile(path.join(stubDirectory, 'systemctl'), SYSTEMCTL_STUB, {
    mode: EXECUTABLE_MODE,
  })
  const systemctlLog = path.join(scratch, 'systemctl.log')
  const setupEnv: NodeJS.ProcessEnv = {
    ...env,
    PATH: `${stubDirectory}:${env.PATH ?? ''}`,
    [SYSTEMCTL_LOG_VARIABLE]: systemctlLog,
  }
  const setup = await runChecked(
    cliShim,
    ['setup', '--yes', '--skip-providers', '--json'],
    setupEnv,
    true,
  )
  const calls = await fs.readFile(systemctlLog, 'utf8').catch(() => '')
  assertSetupProbedSystemd(setup.stdout, calls)
  // Setup starts a Host when it installs no service.
  await runChecked(cliShim, ['host', 'stop', '--wait', '--json'], env, true)
}

export async function smokeStandaloneInstall(tarballPath: string) {
  const resolvedTarball = path.resolve(tarballPath)
  const parsed = parseTarballName(resolvedTarball)
  const tarballBytes = await fs.readFile(resolvedTarball)
  const realSha256 = createHash('sha256').update(tarballBytes).digest('hex')

  let servedSha256 = TAMPERED_SHA256
  const server = http.createServer((request, response) => {
    const base = `http://127.0.0.1:${String(tcpPortOf(server))}`
    if (request.url === '/release') {
      response.writeHead(HTTP_OK, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          tag_name: `v${parsed.version}`,
          assets: [
            { browser_download_url: `${base}/download/${parsed.fileName}` },
            { browser_download_url: `${base}/download/SHA256SUMS.txt` },
          ],
        }),
      )
      return
    }
    if (request.url === `/download/${parsed.fileName}`) {
      response.writeHead(HTTP_OK, { 'content-type': 'application/gzip' })
      response.end(tarballBytes)
      return
    }
    if (request.url === '/download/SHA256SUMS.txt') {
      response.writeHead(HTTP_OK, { 'content-type': 'text/plain' })
      response.end(`${servedSha256}  ${parsed.fileName}\n`)
      return
    }
    response.writeHead(HTTP_NOT_FOUND)
    response.end()
  })

  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-install-smoke-'))
  await fs.mkdir(path.join(scratch, 'home'), { recursive: true })
  await fs.mkdir(path.join(scratch, 'tmp'), { recursive: true })

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const releaseApiUrl = `http://127.0.0.1:${String(tcpPortOf(server))}/release`
    const env = isolatedEnv(scratch, releaseApiUrl)
    const home = path.join(scratch, 'home')
    const hostRoot = path.join(home, '.local', 'lib', 'openwaggle', 'host')
    const cliShim = path.join(home, '.local', 'bin', 'openwaggle')

    // 1. Fail-closed check: tampered checksum must refuse and leave nothing installed.
    const tampered = await runChecked(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      env,
      false,
    )
    if (!tampered.stderr.includes('Checksum mismatch')) {
      throw new Error(`Expected checksum mismatch error, got: ${tampered.stderr}`)
    }
    if ((await pathExists(hostRoot)) || (await pathExists(cliShim))) {
      throw new Error('Failed checksum verification still left files installed.')
    }

    // 2. Valid checksum: install tarball, set up current symlink, and run `openwaggle setup`.
    servedSha256 = realSha256
    await runChecked('bash', ['scripts/install.sh', '--server', '--yes', '--no-service'], env, true)
    const currentLink = await fs.readlink(path.join(hostRoot, 'current'))
    if (currentLink !== parsed.version) {
      throw new Error(`Expected current symlink '${parsed.version}', got '${currentLink}'.`)
    }

    // 3. Exercise the installed CLI via ~/.local/bin/openwaggle.
    const versionOut = await runChecked(cliShim, ['--version'], env, true)
    if (!versionOut.stdout.includes(parsed.version)) {
      throw new Error(`Unexpected --version output: ${versionOut.stdout}`)
    }
    const providersOut = await runChecked(cliShim, ['providers', 'list', '--json'], env, true)
    assertProvidersEnvelope(providersOut.stdout)

    await runChecked(cliShim, ['host', 'start', '--json'], env, true)
    await runChecked(cliShim, ['host', 'stop', '--wait', '--json'], env, true)
    await smokeSetupServiceProbe(cliShim, scratch, env)

    // 4. Uninstall cleanly and verify layout and managed shim are gone.
    await runChecked(cliShim, ['uninstall', '--yes', '--json'], env, true)
    if ((await pathExists(hostRoot)) || (await pathExists(cliShim))) {
      throw new Error('openwaggle uninstall --yes left Host files or managed CLI shim behind.')
    }
  } finally {
    const cliShim = path.join(scratch, 'home', '.local', 'bin', 'openwaggle')
    if (await pathExists(cliShim)) {
      await execFile(cliShim, ['host', 'stop', '--wait'], {
        env: isolatedEnv(scratch, ''),
        timeout: CLEANUP_STOP_TIMEOUT_MS,
      }).catch(() => undefined)
    }
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await fs.rm(scratch, { recursive: true, force: true })
  }
}

runWhenInvokedDirectly(import.meta.url, async () => {
  const tarballPath = process.argv[EXPECTED_ARGS_INDEX]
  if (!tarballPath) {
    throw new Error('Usage: bun scripts/standalone-install-smoke.ts <tarball.tar.gz>')
  }
  await smokeStandaloneInstall(tarballPath)
  process.stdout.write(`standalone-install-smoke: passed (${path.basename(tarballPath)})\n`)
})
