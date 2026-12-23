/**
 * CI smoke for the standalone Linux Session Host's `openwaggle update` (ADR 0095). From the freshly
 * built tarball it makes two later versions, a working one and one whose Session Host cannot
 * start, and serves them with their SHA256SUMS.txt over loopback HTTP. In an isolated HOME/XDG it
 * installs the built version as `install.sh --server` lays it out, then proves that the update
 * refuses a bad checksum without touching anything, updates to the working version (current moves
 * and the new Host answers), that the Host it started holds no update lock and an update refuses a
 * lock another process holds, and moves back when the next version does not start.
 *
 * Usage: bun scripts/standalone-update-smoke.ts <path-to-openwaggle-host-tarball.tar.gz>
 */
import { execFile as execFileCallback } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { parseTarballName } from './standalone-install-smoke.ts'
import { runWhenInvokedDirectly } from './support/direct-invocation.ts'

const execFile = promisify(execFileCallback)
const COMMAND_TIMEOUT_MS = 300_000
const CLEANUP_STOP_TIMEOUT_MS = 30_000
const BYTES_PER_MIB = 1024 * 1024
const MAX_OUTPUT_BUFFER_BYTES = 10 * BYTES_PER_MIB
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const SHA256_HEX_LENGTH = 64
const EXPECTED_ARGS_INDEX = 2
const EXIT_FAILURE = 1
const EXIT_CONFLICT = 6
const JSON_INDENT = 2
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/u
/** The Session Host's boot file; without it a version's Host cannot start. */
const HOST_BOOT_FILE = path.join('app', 'out', 'main', 'host-boot.js')

interface ServedVersion {
  readonly fileName: string
  readonly bytes: Buffer
  readonly sha256: string
}

interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** The next release version: the prerelease number, or the patch of a stable version, plus one. */
export function nextVersion(version: string) {
  const match = VERSION_PATTERN.exec(version)
  if (!match) throw new Error(`Cannot derive a later version from ${version}.`)
  const [, major, minor, patch, channel, sequence] = match
  return channel
    ? `${major}.${minor}.${patch}-${channel}.${Number(sequence) + 1}`
    : `${major}.${minor}.${Number(patch) + 1}`
}

function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv) {
  try {
    const result = await execFile(command, [...args], {
      env,
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BUFFER_BYTES,
    })
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr } satisfies CommandResult
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error)) throw error
    const output = (key: string) => {
      const value: unknown = Reflect.get(error, key)
      return typeof value === 'string' ? value : ''
    }
    const code = Number(error.code)
    return {
      exitCode: Number.isInteger(code) ? code : EXIT_FAILURE,
      stdout: output('stdout'),
      stderr: output('stderr'),
    } satisfies CommandResult
  }
}

function expectExit(result: CommandResult, exitCode: number, step: string) {
  if (result.exitCode !== exitCode) {
    throw new Error(
      `${step}: expected exit ${exitCode}, got ${result.exitCode}.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
    )
  }
}

async function editJson(file: string, version: string) {
  const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`${file} holds no object.`)
  await fs.writeFile(file, `${JSON.stringify({ ...parsed, version }, null, JSON_INDENT)}\n`)
}

/**
 * Turns the extracted release folder into `version` (its root name and the version its
 * `package.json` and `standalone.json` give), packs it, and returns the tarball.
 */
async function packVersion(input: {
  readonly work: string
  readonly root: string
  readonly version: string
  readonly arch: string
  readonly breakHost: boolean
}) {
  const rootName = `openwaggle-host-${input.version}-linux-${input.arch}`
  await fs.rename(path.join(input.work, input.root), path.join(input.work, rootName))
  const app = path.join(input.work, rootName, 'app')
  await editJson(path.join(app, 'package.json'), input.version)
  await editJson(path.join(app, 'standalone.json'), input.version)
  if (input.breakHost) await fs.rm(path.join(input.work, rootName, HOST_BOOT_FILE))
  const fileName = `${rootName}.tar.gz`
  const tarball = path.join(input.work, fileName)
  await execFile('tar', ['-czf', tarball, '-C', input.work, rootName], {
    timeout: COMMAND_TIMEOUT_MS,
  })
  const bytes = await fs.readFile(tarball)
  await fs.rm(tarball)
  return { rootName, served: { fileName, bytes, sha256: sha256(bytes) } }
}

function tcpPortOf(server: http.Server) {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('No loopback address.')
  return address.port
}

/** Release metadata at `/release/<key>`, its tarball and SHA256SUMS.txt under `/download/<key>/`. */
function serveReleases(releases: ReadonlyMap<string, ServedVersion & { readonly listed: string }>) {
  const server = http.createServer((request, response) => {
    const base = `http://127.0.0.1:${String(tcpPortOf(server))}`
    const [, kind, key, file] =
      /^\/(release|download)\/([^/]+)(?:\/(.+))?$/u.exec(request.url ?? '') ?? []
    const release = key === undefined ? undefined : releases.get(key)
    if (!release) {
      response.writeHead(HTTP_NOT_FOUND)
      response.end()
      return
    }
    if (kind === 'release') {
      response.writeHead(HTTP_OK, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          tag_name: `v${release.fileName.replace(/^openwaggle-host-(.+)-linux-.+$/u, '$1')}`,
          assets: [release.fileName, 'SHA256SUMS.txt'].map((name) => ({
            name,
            browser_download_url: `${base}/download/${key}/${name}`,
          })),
        }),
      )
      return
    }
    response.writeHead(HTTP_OK)
    response.end(
      file === 'SHA256SUMS.txt' ? `${release.listed}  ${release.fileName}\n` : release.bytes,
    )
  })
  return server
}

function isolatedEnv(root: string) {
  const home = path.join(root, 'home')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    TMPDIR: path.join(root, 'tmp'),
    CI: '1',
    DO_NOT_TRACK: '1',
  }
  return env
}

async function readStatus(launcher: string, env: NodeJS.ProcessEnv) {
  const status = await run(launcher, ['status', '--json'], env)
  expectExit(status, 0, 'openwaggle status --json')
  const parsed: unknown = JSON.parse(status.stdout)
  const result: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'result') : null
  const host: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'host') : null
  const version: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'version') : null
  const state: unknown =
    typeof host === 'object' && host !== null ? Reflect.get(host, 'state') : null
  return { version, state }
}

async function expectRunning(hostRoot: string, version: string, env: NodeJS.ProcessEnv) {
  const current = await fs.readlink(path.join(hostRoot, 'current'))
  if (current !== version) throw new Error(`Expected current to name ${version}, got ${current}.`)
  const status = await readStatus(path.join(hostRoot, 'current', 'bin', 'openwaggle'), env)
  if (status.version !== version || status.state !== 'running') {
    throw new Error(`Expected a running ${version} Host, got ${JSON.stringify(status)}.`)
  }
}

export async function smokeStandaloneUpdate(tarballPath: string) {
  const built = parseTarballName(path.resolve(tarballPath))
  const working = nextVersion(built.version)
  const failing = nextVersion(working)
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-update-smoke-'))
  const env = isolatedEnv(scratch)
  const hostRoot = path.join(scratch, 'home', '.local', 'lib', 'openwaggle', 'host')
  const releases = new Map<string, ServedVersion & { readonly listed: string }>()
  const server = serveReleases(releases)
  try {
    await fs.mkdir(path.join(scratch, 'tmp'), { recursive: true })
    await fs.mkdir(hostRoot, { recursive: true })
    // The built version, installed as install.sh --server leaves it.
    await execFile('tar', ['-xzf', path.resolve(tarballPath), '-C', hostRoot])
    const builtRoot = `openwaggle-host-${built.version}-linux-${built.arch}`
    await fs.rename(path.join(hostRoot, builtRoot), path.join(hostRoot, built.version))
    await fs.symlink(built.version, path.join(hostRoot, 'current'))
    // The two later versions, packed from one more copy of the built release.
    const work = path.join(scratch, 'work')
    await fs.mkdir(work)
    await execFile('tar', ['-xzf', path.resolve(tarballPath), '-C', work])
    const second = await packVersion({
      work,
      root: builtRoot,
      version: working,
      arch: built.arch,
      breakHost: false,
    })
    const third = await packVersion({
      work,
      root: second.rootName,
      version: failing,
      arch: built.arch,
      breakHost: true,
    })
    await fs.rm(work, { recursive: true, force: true })
    releases.set('working', { ...second.served, listed: second.served.sha256 })
    releases.set('tampered', { ...second.served, listed: '0'.repeat(SHA256_HEX_LENGTH) })
    releases.set('failing', { ...third.served, listed: third.served.sha256 })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const releaseEnv = (key: string) => ({
      ...env,
      OPENWAGGLE_RELEASE_API_URL: `http://127.0.0.1:${String(tcpPortOf(server))}/release/${key}`,
    })
    const launcher = path.join(hostRoot, 'current', 'bin', 'openwaggle')

    // 1. A check reports the working version and changes nothing.
    const check = await run(launcher, ['update', '--check', '--json'], releaseEnv('working'))
    expectExit(check, 0, 'openwaggle update --check --json')
    if (!check.stdout.includes(`"version": "${working}"`)) {
      throw new Error(`update --check --json did not report ${working}: ${check.stdout}`)
    }

    // 2. A checksum mismatch installs nothing and keeps the built version current.
    const tampered = await run(launcher, ['update', '--yes'], releaseEnv('tampered'))
    expectExit(tampered, EXIT_FAILURE, 'openwaggle update with a bad checksum')
    if (!tampered.stderr.includes('Checksum mismatch')) {
      throw new Error(`Expected a checksum mismatch, got: ${tampered.stderr}`)
    }
    if ((await fs.readdir(hostRoot)).includes(working)) {
      throw new Error('A failed checksum still left a version folder behind.')
    }

    // 3. The working version installs beside the built one, and its Host answers.
    expectExit(
      await run(launcher, ['update', '--yes'], releaseEnv('working')),
      0,
      'openwaggle update',
    )
    await expectRunning(hostRoot, working, env)
    if (!(await fs.readdir(hostRoot)).includes(built.version)) {
      throw new Error(`The update removed the previous version ${built.version}.`)
    }

    // 4. The Host it started holds no lock; an update refuses one another process holds.
    const lockFile = path.join(hostRoot, '.update.lock')
    expectExit(await run('flock', ['-n', lockFile, 'true'], env), 0, 'flock after the update')
    const lockedArgs = ['-n', lockFile, launcher, 'update', '--yes']
    const locked = await run('flock', lockedArgs, releaseEnv('failing'))
    expectExit(locked, EXIT_CONFLICT, 'openwaggle update while another process holds the lock')
    if (!locked.stderr.includes('Another OpenWaggle install or update is changing')) {
      throw new Error(`Expected the update to refuse a held lock, got: ${locked.stderr}`)
    }

    // 5. A version whose Host cannot start moves current back to the working one.
    const rolledBack = await run(launcher, ['update', '--yes'], releaseEnv('failing'))
    expectExit(rolledBack, EXIT_FAILURE, 'openwaggle update to a failing version')
    if (!rolledBack.stderr.includes(`moved back to ${working}`)) {
      throw new Error(`Expected a rollback to ${working}, got: ${rolledBack.stderr}`)
    }
    if ((await fs.readdir(hostRoot)).includes(failing)) {
      throw new Error(`The rollback left the failed version ${failing} behind.`)
    }
    await expectRunning(hostRoot, working, env)
  } finally {
    const launcher = path.join(hostRoot, 'current', 'bin', 'openwaggle')
    await execFile(launcher, ['host', 'stop', '--wait'], {
      env,
      timeout: CLEANUP_STOP_TIMEOUT_MS,
    }).catch(() => undefined)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await fs.rm(scratch, { recursive: true, force: true })
  }
}

runWhenInvokedDirectly(import.meta.url, async () => {
  const tarballPath = process.argv[EXPECTED_ARGS_INDEX]
  if (!tarballPath) {
    throw new Error('Usage: bun scripts/standalone-update-smoke.ts <tarball.tar.gz>')
  }
  await smokeStandaloneUpdate(tarballPath)
  process.stdout.write(`standalone-update-smoke: passed (${path.basename(tarballPath)})\n`)
})
