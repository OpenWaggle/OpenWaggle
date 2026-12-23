import { execFile as execFileCallback } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import * as Effect from 'effect/Effect'
import { bindHostAppPaths } from '../../../host-shell/app-paths'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { makeServerSystem } from '../server-system'
import { standaloneHostRootName, standaloneHostTarballFileName } from '../standalone-host-names'
import type { ReleaseFetch } from '../standalone-release-fetch'
import type { CommandOutcome, ServerSystem } from '../systemd-service'

const NOT_FAKED_EXIT_CODE = 127

/**
 * The real server system with its home in a temporary folder. Commands run through `onExec`; only
 * `tar` runs for real, so no test reaches the machine's own systemd or Session Host.
 */
export async function liveServerSystem(input: {
  readonly home: string
  readonly onExec?: (
    command: string,
    args: readonly string[],
    options: { readonly timeoutMs?: number } | undefined,
  ) => CommandOutcome | undefined
  /** Whether `/run/systemd/system` exists, as on a machine whose init is systemd. */
  readonly systemd?: boolean
}) {
  bindHostAppPaths({
    userData: () => path.join(input.home, '.config', 'openwaggle'),
    logs: () => path.join(input.home, 'logs'),
    appRoot: () => path.join(input.home, 'app'),
  })
  const live = await Effect.runPromise(
    makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
  )
  const calls: { readonly command: string; readonly args: readonly string[] }[] = []
  const system: ServerSystem = {
    ...live,
    // systemd's checks ask for Linux, so the boot service is testable on any computer.
    platform: input.systemd ? 'linux' : live.platform,
    homeDir: input.home,
    xdgConfigHome: path.join(input.home, '.config'),
    xdgDataHome: path.join(input.home, '.local', 'share'),
    currentStandaloneLauncher: undefined,
    exists: (filePath) =>
      filePath === '/run/systemd/system'
        ? Effect.succeed(input.systemd === true)
        : live.exists(filePath),
    exec: (command, args, options) => {
      calls.push({ command, args })
      // Real `tar`, also as `env LC_ALL=C tar …` for listing.
      if (command === 'tar' || (command === 'env' && args[1] === 'tar')) {
        return live.exec(command, args, options)
      }
      const outcome = input.onExec?.(command, args, options) ?? {
        exitCode: NOT_FAKED_EXIT_CODE,
        stdout: '',
        stderr: `${command} is not faked`,
      }
      return Effect.succeed(outcome)
    },
  }
  return { system, calls }
}

const execFile = promisify(execFileCallback)
const temporaryRoots: string[] = []

export async function makeTemporaryDirectory(prefix: string) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryRoots.push(directory)
  return directory
}

export async function removeTemporaryDirectories() {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
}

export function sha256Hex(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** The files of a standalone Host release folder, as the tarball builder lays them out. */
export async function writeHostLayout(
  root: string,
  input: { readonly version: string; readonly arch?: string; readonly launcherMode?: number },
) {
  const arch = input.arch ?? 'x64'
  await fs.mkdir(path.join(root, 'bin'), { recursive: true })
  await fs.mkdir(path.join(root, 'node', 'bin'), { recursive: true })
  await fs.mkdir(path.join(root, 'app', 'out', 'main'), { recursive: true })
  await fs.writeFile(path.join(root, 'bin', 'openwaggle'), '#!/bin/sh\n', {
    mode: input.launcherMode ?? 0o755,
  })
  await fs.writeFile(path.join(root, 'node', 'bin', 'node'), '#!/bin/sh\n', { mode: 0o755 })
  await fs.writeFile(path.join(root, 'app', 'out', 'main', 'cli-boot.js'), '')
  await fs.writeFile(
    path.join(root, 'app', 'package.json'),
    JSON.stringify({ name: 'openwaggle', version: input.version }),
  )
  await fs.writeFile(
    path.join(root, 'app', 'standalone.json'),
    JSON.stringify({ kind: 'standalone-host', version: input.version, platform: 'linux', arch }),
  )
}

/** A tarball as a release publishes it: one root folder named for the version and arch. */
export async function makeHostTarball(input: {
  readonly version: string
  readonly arch?: string
  readonly layoutVersion?: string
  readonly launcherMode?: number
}) {
  const arch = input.arch ?? 'x64'
  const work = await makeTemporaryDirectory('openwaggle-update-tarball-')
  const rootName = standaloneHostRootName(input.version, arch)
  await writeHostLayout(path.join(work, rootName), {
    version: input.layoutVersion ?? input.version,
    arch,
    ...(input.launcherMode === undefined ? {} : { launcherMode: input.launcherMode }),
  })
  const fileName = standaloneHostTarballFileName(input.version, arch)
  const tarballPath = path.join(work, fileName)
  await execFile('tar', ['-czf', tarballPath, '-C', work, rootName])
  const bytes = new Uint8Array(await fs.readFile(tarballPath))
  return { fileName, tarballPath, bytes, sha256: sha256Hex(bytes) }
}

/** Installs a version folder and points `current` at it, as `install.sh --server` leaves them. */
export async function installHostVersion(hostRoot: string, version: string) {
  await writeHostLayout(path.join(hostRoot, version), { version })
  await fs.rm(path.join(hostRoot, 'current'), { force: true })
  await fs.symlink(version, path.join(hostRoot, 'current'))
}

export interface ServedRelease {
  readonly tag: string
  readonly files: Readonly<Record<string, Uint8Array<ArrayBuffer> | string>>
  /** Assets listed in the metadata whose download answers 404. */
  readonly listed?: readonly string[]
}

/**
 * A fake of GitHub's release API and downloads at `https://releases.test`, answering what it is
 * given; every request it saw is recorded.
 */
export function fakeReleaseServer(releases: readonly ServedRelease[]) {
  const requests: string[] = []
  const base = 'https://releases.test'
  const releaseJson = (release: ServedRelease) => ({
    tag_name: release.tag,
    assets: [...Object.keys(release.files), ...(release.listed ?? [])].map((name) => ({
      name,
      browser_download_url: `${base}/download/${release.tag}/${name}`,
    })),
  })
  const fetch: ReleaseFetch = async (url) => {
    requests.push(url)
    const parsed = new URL(url)
    if (parsed.pathname === '/releases') {
      const page = Number(parsed.searchParams.get('page') ?? '1')
      return Response.json(page === 1 ? releases.map(releaseJson) : [])
    }
    const tagged = /^\/releases\/tags\/(.+)$/u.exec(parsed.pathname)
    if (tagged) {
      const tag = decodeURIComponent(tagged[1] ?? '')
      const release = releases.find((candidate) => candidate.tag === tag)
      return release ? Response.json(releaseJson(release)) : new Response(null, { status: 404 })
    }
    const download = /^\/download\/([^/]+)\/(.+)$/u.exec(parsed.pathname)
    const file = releases.find((release) => release.tag === download?.[1])?.files[
      download?.[2] ?? ''
    ]
    return file === undefined ? new Response(null, { status: 404 }) : new Response(file)
  }
  return { fetch, requests, releasesApiUrl: `${base}/releases` }
}

export function checksumsFor(entries: Readonly<Record<string, string>>) {
  return Object.entries(entries)
    .map(([name, hash]) => `${hash}  ${name}\n`)
    .join('')
}
