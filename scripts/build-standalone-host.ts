/**
 * Builds the standalone Linux Session Host tarball (`openwaggle-host-<version>-linux-<arch>.tar.gz`,
 * ADR 0095) for `linux-x64` (supported) and `linux-arm64` (labelled preview).
 *
 *   bun scripts/build-standalone-host.ts --arch <x64|arm64> [--out <dir>] [--cache-dir <dir>]
 *
 * Requires `bun run docs:generate` and `electron-vite build` to have produced `build/openwaggle-docs`
 * and `out/main`. Compiles `better-sqlite3` and `node-pty` from source inside staging against the
 * bundled Node 26.15.0 headers so the checkout's own `node_modules` is never mutated.
 */
import { execFile as execFileCallback } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { STANDALONE_BUILD_MARKER } from '../src/main/adapters/node-host/node-build-identity'
import {
  CLI_BOOT_FILE_NAME,
  CLI_MAIN_FILE_NAME,
  HOST_BOOT_FILE_NAME,
  HOST_MAIN_FILE_NAME,
} from '../src/main/host-main-file'
import {
  resolveStandaloneHostPackagePlan,
  standaloneHostRequiredRoots,
} from './standalone-host-closure'
import {
  STANDALONE_HOST_RESOURCES,
  standaloneHostLauncherScript,
  standaloneHostMetadataJson,
  standaloneHostPackageJson,
  standaloneHostRootName,
  standaloneHostTarballFileName,
} from './standalone-host-layout'
import {
  defaultNodeCacheDirectory,
  extractPinnedNodeArchive,
  isStandaloneHostArch,
  privatePinnedNodeArchive,
  STANDALONE_HOST_NODE_DISTRIBUTIONS,
  type StandaloneHostArch,
  trimBundledNodeDirectory,
} from './standalone-host-node'
import {
  assertStagedPackagePlan,
  copyBundledPackageAssets,
  copyFilteredTree,
  pathExists,
  rebuildStagedNativeModules,
} from './standalone-host-stage'
import { shouldIncludeHostMainFile, shouldIncludeHostNodeModuleFile } from './standalone-host-trim'
import { isInvokedDirectly } from './support/direct-invocation'

const execFile = promisify(execFileCallback)

const FIRST_CLI_ARGUMENT = 2
const JSON_INDENT_SPACES = 2
const EXECUTABLE_MODE = 0o755
const BYTES_PER_MEGABYTE = 1024 * 1024
const TAR_CREATE_TIMEOUT_MS = 300_000
const TAR_MAX_BUFFER_BYTES = 16 * 1024 * 1024

const REQUIRED_MAIN_FILES = [
  HOST_BOOT_FILE_NAME,
  HOST_MAIN_FILE_NAME,
  CLI_BOOT_FILE_NAME,
  CLI_MAIN_FILE_NAME,
] as const

export interface BuildStandaloneHostCliOptions {
  readonly arch: StandaloneHostArch
  readonly outDirectory: string
  readonly cacheDirectory?: string
}

export function parseBuildStandaloneHostArgs(
  args: readonly string[],
  defaultArch: string = process.arch,
) {
  let arch: string | undefined = defaultArch
  let outDirectory = 'dist'
  let cacheDirectory: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--') continue
    if (arg === '--arch') {
      index += 1
      arch = args[index]
      continue
    }
    if (arg === '--out') {
      index += 1
      const value = args[index]
      if (value === undefined || value.startsWith('--')) throw new Error('Missing value for --out.')
      outDirectory = value
      continue
    }
    if (arg === '--cache-dir') {
      index += 1
      const value = args[index]
      if (value === undefined || value.startsWith('--')) {
        throw new Error('Missing value for --cache-dir.')
      }
      cacheDirectory = value
      continue
    }
    throw new Error(
      `Unknown argument ${String(arg)}. Usage: build-standalone-host.ts --arch <x64|arm64> [--out <dir>] [--cache-dir <dir>]`,
    )
  }
  if (!isStandaloneHostArch(arch)) {
    throw new Error(
      `Unsupported standalone Host architecture ${String(arch)}; expected x64 or arm64.`,
    )
  }
  const options: BuildStandaloneHostCliOptions = {
    arch,
    outDirectory,
    ...(cacheDirectory === undefined ? {} : { cacheDirectory }),
  }
  return options
}

async function readRootVersion(projectRoot: string) {
  const raw = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    typeof parsed.version !== 'string' ||
    parsed.version.length === 0
  ) {
    throw new Error('Could not read a non-empty version from package.json.')
  }
  return parsed.version
}

async function assertBuildPrerequisites(projectRoot: string, arch: StandaloneHostArch) {
  if (process.platform !== 'linux' || process.arch !== arch) {
    throw new Error(
      `Standalone Linux ${arch} Host tarball must be built on linux-${arch} (current host: ${process.platform}-${process.arch}).`,
    )
  }
  for (const fileName of REQUIRED_MAIN_FILES) {
    const filePath = path.join(projectRoot, 'out', 'main', fileName)
    if (!(await pathExists(filePath))) {
      throw new Error(`Missing ${filePath}; run \`bunx electron-vite build\` first.`)
    }
  }
  const docsIndex = path.join(projectRoot, 'build', 'openwaggle-docs', 'index.json')
  if (!(await pathExists(docsIndex))) {
    throw new Error(`Missing ${docsIndex}; run \`bun run docs:generate\` first.`)
  }
}

async function stageStandaloneHostRoot(input: {
  readonly projectRoot: string
  readonly packageRoot: string
  readonly nodeArchivePath: string
  readonly version: string
  readonly arch: StandaloneHostArch
}) {
  const stagedNodeDir = path.join(input.packageRoot, 'node')
  const appDir = path.join(input.packageRoot, 'app')
  const appMainDir = path.join(appDir, 'out', 'main')
  const appNodeModulesDir = path.join(appDir, 'node_modules')
  const binDir = path.join(input.packageRoot, 'bin')

  await extractPinnedNodeArchive(input.nodeArchivePath, stagedNodeDir)
  await fs.mkdir(appMainDir, { recursive: true })
  await fs.writeFile(
    path.join(appDir, 'package.json'),
    `${JSON.stringify(standaloneHostPackageJson(input.version), null, JSON_INDENT_SPACES)}\n`,
  )
  await fs.writeFile(
    path.join(appDir, STANDALONE_BUILD_MARKER),
    `${JSON.stringify(standaloneHostMetadataJson(input.version, input.arch, standaloneHostRequiredRoots()), null, JSON_INDENT_SPACES)}\n`,
  )
  await copyFilteredTree(
    path.join(input.projectRoot, 'out', 'main'),
    appMainDir,
    shouldIncludeHostMainFile,
  )

  const plan = resolveStandaloneHostPackagePlan({
    projectRoot: input.projectRoot,
    targetArch: input.arch,
  })
  for (const [packageName, sourceDirectory] of plan.hoisted) {
    await copyFilteredTree(sourceDirectory, path.join(appNodeModulesDir, packageName), (rel) =>
      shouldIncludeHostNodeModuleFile(packageName, rel, input.arch),
    )
  }
  for (const placement of plan.nested) {
    await copyFilteredTree(
      placement.sourceDirectory,
      path.join(appNodeModulesDir, placement.relativePath),
      (rel) => shouldIncludeHostNodeModuleFile(placement.name, rel, input.arch),
    )
  }
  await assertStagedPackagePlan(appNodeModulesDir, plan)
  await copyBundledPackageAssets(input.projectRoot, appNodeModulesDir)
  await rebuildStagedNativeModules({
    projectRoot: input.projectRoot,
    stagedNodeDirectory: stagedNodeDir,
    appNodeModulesDirectory: appNodeModulesDir,
  })
  await trimBundledNodeDirectory(stagedNodeDir)

  for (const resource of STANDALONE_HOST_RESOURCES) {
    const sourceResource = path.join(input.projectRoot, resource.from)
    if (!(await pathExists(sourceResource))) {
      throw new Error(`Missing standalone Host resource ${resource.from}.`)
    }
    await fs.cp(sourceResource, path.join(input.packageRoot, resource.to), {
      recursive: true,
      dereference: true,
    })
  }

  await fs.mkdir(binDir, { recursive: true })
  const launcherPath = path.join(binDir, 'openwaggle')
  await fs.writeFile(launcherPath, standaloneHostLauncherScript(), 'utf8')
  await fs.chmod(launcherPath, EXECUTABLE_MODE)
}

async function buildStandaloneHostTarball(
  options: BuildStandaloneHostCliOptions,
  projectRoot: string = process.cwd(),
) {
  await assertBuildPrerequisites(projectRoot, options.arch)
  const version = await readRootVersion(projectRoot)
  const distribution = STANDALONE_HOST_NODE_DISTRIBUTIONS[options.arch]
  const cacheDirectory = options.cacheDirectory ?? defaultNodeCacheDirectory(projectRoot)

  const rootName = standaloneHostRootName(version, options.arch)
  const tarballFileName = standaloneHostTarballFileName(version, options.arch)
  const outDirectory = path.resolve(projectRoot, options.outDirectory)
  const tarballPath = path.join(outDirectory, tarballFileName)
  const stagingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-tarball-'))

  try {
    // Extracted from a verified private copy, never the shared cache file (standalone-host-node.ts).
    const nodeArchivePath = await privatePinnedNodeArchive({
      distribution,
      cacheDirectory,
      privateDirectory: stagingDirectory,
    })
    await stageStandaloneHostRoot({
      projectRoot,
      packageRoot: path.join(stagingDirectory, rootName),
      nodeArchivePath,
      version,
      arch: options.arch,
    })
    await fs.mkdir(outDirectory, { recursive: true })
    const tempTarball = path.join(outDirectory, `${tarballFileName}.part-${randomUUID()}`)
    try {
      await execFile('tar', ['-czf', tempTarball, '-C', stagingDirectory, rootName], {
        timeout: TAR_CREATE_TIMEOUT_MS,
        maxBuffer: TAR_MAX_BUFFER_BYTES,
      })
      await fs.rename(tempTarball, tarballPath)
    } catch (error) {
      await fs.rm(tempTarball, { force: true }).catch(() => undefined)
      throw error
    }
  } finally {
    await fs.rm(stagingDirectory, { recursive: true, force: true })
  }

  const { size } = await fs.stat(tarballPath)
  return { tarballPath, size, version }
}

async function main() {
  const options = parseBuildStandaloneHostArgs(process.argv.slice(FIRST_CLI_ARGUMENT))
  const built = await buildStandaloneHostTarball(options)
  const megabytes = (built.size / BYTES_PER_MEGABYTE).toFixed(1)
  console.log(
    `Built standalone Linux ${options.arch} Host tarball: ${built.tarballPath} (${megabytes} MiB)`,
  )
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
