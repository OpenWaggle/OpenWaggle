/** Finds the packaged apps and standalone Host tarballs the native platform-floor guard inspects. */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { STANDALONE_BUILD_MARKER } from '../src/main/adapters/node-host/node-build-identity'

const execFile = promisify(execFileCallback)

type FloorTargetPlatform = 'darwin' | 'linux' | 'win32'
export type FloorTargetKind = 'desktop-app' | 'host-tarball'

export interface FloorTarget {
  readonly root: string
  readonly platform: FloorTargetPlatform
  readonly kind: FloorTargetKind
  readonly cleanup?: () => Promise<void>
}

const PLATFORMS: readonly FloorTargetPlatform[] = ['darwin', 'linux', 'win32']
const PLATFORM_FLAG = '--platform'
const DIST_DIR = 'dist'
const APPIMAGE_SUFFIX = '.AppImage'
const TARBALL_SUFFIX = '.tar.gz'
const HOST_TARBALL_PATTERN = /^openwaggle-host-.+-linux-(?:x64|arm64)\.tar\.gz$/u
const EXTRACT_TIMEOUT_MS = 300_000
const EXECUTABLE_MODE = 0o755
const EXEC_MAX_BUFFER_BYTES = 64 * 1024 * 1024

function isFloorPlatform(value: string | undefined): value is FloorTargetPlatform {
  return PLATFORMS.some((platform) => platform === value)
}

export function parseFloorArguments(
  args: readonly string[],
  hostPlatform: string = process.platform,
) {
  const paths: string[] = []
  let platform: string | undefined = hostPlatform
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === '--') continue
    if (argument === PLATFORM_FLAG) {
      index += 1
      platform = args[index]
      continue
    }
    if (argument !== undefined) paths.push(argument)
  }
  if (!isFloorPlatform(platform)) {
    throw new Error(
      `Usage: check-native-platform-floor.ts [${PLATFORM_FLAG} darwin|linux|win32] [app paths...]`,
    )
  }
  return { platform, paths }
}

async function directoryEntries(directory: string) {
  return fs.readdir(directory, { withFileTypes: true }).catch(() => [])
}

async function pathExists(filePath: string) {
  return fs.access(filePath).then(
    () => true,
    () => false,
  )
}

function isLinuxPackagedArtifact(entry: { readonly isFile: () => boolean; readonly name: string }) {
  return (
    entry.isFile() &&
    (entry.name.endsWith(APPIMAGE_SUFFIX) || HOST_TARBALL_PATTERN.test(entry.name))
  )
}

/** The packaged outputs electron-builder and build-standalone-host leave in `dist` for one platform. */
export async function discoverPackagedApps(
  platform: FloorTargetPlatform,
  distDirectory: string = DIST_DIR,
) {
  const entries = await directoryEntries(distDirectory)
  const found: string[] = []
  for (const entry of entries) {
    const entryPath = path.join(distDirectory, entry.name)
    if (platform === 'linux' && isLinuxPackagedArtifact(entry)) {
      found.push(entryPath)
    }
    if (platform === 'win32' && entry.isDirectory() && entry.name === 'win-unpacked') {
      found.push(entryPath)
    }
    if (platform === 'darwin' && entry.isDirectory()) {
      for (const child of await directoryEntries(entryPath)) {
        if (child.isDirectory() && child.name.endsWith('.app')) {
          found.push(path.join(entryPath, child.name))
        }
      }
    }
  }
  if (found.length === 0) {
    throw new Error(`No packaged ${platform} app found under ${distDirectory}.`)
  }
  return found.sort((left, right) => left.localeCompare(right))
}

/**
 * Unpacks an AppImage with its own runtime, so the guard reads the exact bytes users download.
 * That runtime only runs on Linux x64; elsewhere, extract it first (`unsquashfs -o <offset>`).
 */
async function extractAppImage(appImagePath: string) {
  if (process.platform !== 'linux') {
    throw new Error(
      `Extract ${appImagePath} first and pass the extracted directory; its runtime needs Linux.`,
    )
  }
  const workDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-appimage-'))
  try {
    await fs.chmod(appImagePath, EXECUTABLE_MODE)
    await execFile(path.resolve(appImagePath), ['--appimage-extract'], {
      cwd: workDirectory,
      timeout: EXTRACT_TIMEOUT_MS,
      maxBuffer: EXEC_MAX_BUFFER_BYTES,
    })
  } catch (error) {
    await fs.rm(workDirectory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  return {
    root: path.join(workDirectory, 'squashfs-root'),
    cleanup: () => fs.rm(workDirectory, { recursive: true, force: true }),
  }
}

/** Extracts a standalone Linux Host `.tar.gz` into a temp directory and locates its single root. */
async function extractHostTarball(tarballPath: string) {
  const workDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-host-floor-'))
  try {
    await execFile('tar', ['-xzf', path.resolve(tarballPath), '-C', workDirectory], {
      timeout: EXTRACT_TIMEOUT_MS,
      maxBuffer: EXEC_MAX_BUFFER_BYTES,
    })
    const entries = (await fs.readdir(workDirectory, { withFileTypes: true })).filter((entry) =>
      entry.isDirectory(),
    )
    const [singleRoot] = entries
    if (entries.length !== 1 || singleRoot === undefined) {
      throw new Error(
        `Expected ${tarballPath} to contain one top-level directory; found ${String(entries.length)}.`,
      )
    }
    return {
      root: path.join(workDirectory, singleRoot.name),
      cleanup: () => fs.rm(workDirectory, { recursive: true, force: true }),
    }
  } catch (error) {
    await fs.rm(workDirectory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

async function resolveFloorTarget(appPath: string, platform: FloorTargetPlatform) {
  if (appPath.endsWith(TARBALL_SUFFIX)) {
    const extracted = await extractHostTarball(appPath)
    const target: FloorTarget = {
      root: extracted.root,
      platform: 'linux',
      kind: 'host-tarball',
      cleanup: extracted.cleanup,
    }
    return target
  }
  if (appPath.endsWith(APPIMAGE_SUFFIX)) {
    const extracted = await extractAppImage(appPath)
    const target: FloorTarget = {
      root: extracted.root,
      platform,
      kind: 'desktop-app',
      cleanup: extracted.cleanup,
    }
    return target
  }
  const root = path.resolve(appPath)
  const isStandaloneHost = await pathExists(path.join(root, 'app', STANDALONE_BUILD_MARKER))
  const target: FloorTarget = {
    root,
    platform: isStandaloneHost ? 'linux' : platform,
    kind: isStandaloneHost ? 'host-tarball' : 'desktop-app',
  }
  return target
}

/**
 * The targets the floor guard inspects, extracting each tarball or AppImage into a temp
 * directory the caller removes with `cleanup`. When one path fails, the ones already extracted
 * are removed before the error is thrown, since the caller never receives them.
 */
export async function resolveFloorTargets(
  args: readonly string[],
  hostPlatform: string = process.platform,
) {
  const { platform, paths } = parseFloorArguments(args, hostPlatform)
  const appPaths = paths.length > 0 ? paths : await discoverPackagedApps(platform)
  const targets: FloorTarget[] = []
  try {
    for (const appPath of appPaths) {
      targets.push(await resolveFloorTarget(appPath, platform))
    }
  } catch (error) {
    for (const target of targets) {
      await target.cleanup?.().catch(() => undefined)
    }
    throw error
  }
  return targets
}
