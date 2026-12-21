/**
 * Staging helpers for `scripts/build-standalone-host.ts`: copying filtered trees, Pi's bundled
 * package assets, and compiling `better-sqlite3` and `node-pty` from source against the bundled
 * Node 26.15.0 headers inside staging.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { BUNDLED_PACKAGE_ASSETS, resolvePackageDirectory } from './packaged-runtime-packages'
import type { StandaloneHostPackagePlan } from './standalone-host-closure'

const EXECUTABLE_BIT_MASK = 0o111

const REBUILT_NATIVE_TARGETS = [
  {
    packageName: 'better-sqlite3',
    addonFileName: 'better_sqlite3.node',
    extraArgs: ['--force_build=1'],
    prunedAfterBuild: ['deps', 'src', 'binding.gyp'],
  },
  {
    packageName: 'node-pty',
    addonFileName: 'pty.node',
    extraArgs: [],
    prunedAfterBuild: ['deps', 'src', 'scripts', 'binding.gyp'],
  },
] as const

export async function pathExists(filePath: string) {
  return fs.access(filePath).then(
    () => true,
    () => false,
  )
}

async function copyFilePreservingExec(sourcePath: string, destinationPath: string) {
  await fs.mkdir(path.dirname(destinationPath), { recursive: true })
  const stat = await fs.stat(sourcePath)
  await fs.copyFile(sourcePath, destinationPath)
  if ((stat.mode & EXECUTABLE_BIT_MASK) !== 0) {
    await fs.chmod(destinationPath, stat.mode)
  }
}

export async function copyFilteredTree(
  sourceRoot: string,
  destinationRoot: string,
  includeFile: (relativePosixPath: string) => boolean,
) {
  const walk = async (currentDir: string) => {
    const entries = await fs.readdir(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      const sourcePath = path.join(currentDir, entry.name)
      const relativePosix = path.relative(sourceRoot, sourcePath).split(path.sep).join('/')
      const stat = entry.isSymbolicLink()
        ? await fs.stat(sourcePath).catch(() => null)
        : await fs.lstat(sourcePath)
      if (stat === null) continue
      if (stat.isDirectory()) {
        await walk(sourcePath)
        continue
      }
      if (!stat.isFile() || !includeFile(relativePosix)) continue
      await copyFilePreservingExec(sourcePath, path.join(destinationRoot, relativePosix))
    }
  }
  await walk(sourceRoot)
}

/**
 * The placements of `plan` with no `package.json` in the staged `app/node_modules`: a filter or
 * copy that dropped a package the closure says the Host needs.
 */
export async function missingStagedPackages(
  appNodeModulesDirectory: string,
  plan: StandaloneHostPackagePlan,
) {
  const placements = [...plan.hoisted.keys(), ...plan.nested.map((entry) => entry.relativePath)]
  const missing: string[] = []
  for (const placement of placements) {
    if (!(await pathExists(path.join(appNodeModulesDirectory, placement, 'package.json')))) {
      missing.push(placement)
    }
  }
  return missing
}

export async function assertStagedPackagePlan(
  appNodeModulesDirectory: string,
  plan: StandaloneHostPackagePlan,
) {
  const missing = await missingStagedPackages(appNodeModulesDirectory, plan)
  if (missing.length > 0) {
    throw new Error(
      `The staged standalone Host lacks ${missing.length} planned package(s): ${missing.join(', ')}.`,
    )
  }
}

export async function copyBundledPackageAssets(
  projectRoot: string,
  appNodeModulesDirectory: string,
) {
  for (const [packageName, assets] of Object.entries(BUNDLED_PACKAGE_ASSETS)) {
    const sourcePackageDir = resolvePackageDirectory(packageName, projectRoot)
    if (sourcePackageDir === undefined) {
      throw new Error(`Bundled package asset source ${packageName} is not installed.`)
    }
    const targetPackageDir = path.join(appNodeModulesDirectory, packageName)
    for (const asset of assets) {
      const sourceAsset = path.join(sourcePackageDir, asset)
      if (!(await pathExists(sourceAsset))) {
        throw new Error(`Missing required asset ${asset} in ${packageName}.`)
      }
      await fs.mkdir(path.dirname(path.join(targetPackageDir, asset)), { recursive: true })
      await fs.cp(sourceAsset, path.join(targetPackageDir, asset), {
        recursive: true,
        dereference: true,
      })
    }
  }
}

function runProcessInherited(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} ${args.join(' ')} exited with code ${String(code)}.`))
    })
  })
}

export async function rebuildStagedNativeModules(input: {
  readonly projectRoot: string
  readonly stagedNodeDirectory: string
  readonly appNodeModulesDirectory: string
}) {
  const nodeGyp = path.join(input.projectRoot, 'node_modules', '.bin', 'node-gyp')
  if (!(await pathExists(nodeGyp))) {
    throw new Error(`node-gyp is missing at ${nodeGyp}; run bun install first.`)
  }
  const nodeBinDirectory = path.join(input.stagedNodeDirectory, 'bin')
  const projectBinDirectory = path.join(input.projectRoot, 'node_modules', '.bin')
  const buildPath = [nodeBinDirectory, projectBinDirectory, process.env.PATH]
    .filter((entry): entry is string => entry !== undefined && entry.length > 0)
    .join(':')
  const buildEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: buildPath,
    npm_config_build_from_source: 'true',
    npm_config_nodedir: input.stagedNodeDirectory,
  }

  for (const target of REBUILT_NATIVE_TARGETS) {
    const packageDir = path.join(input.appNodeModulesDirectory, target.packageName)
    if (!(await pathExists(packageDir))) {
      throw new Error(`Staged native package ${target.packageName} is missing from node_modules.`)
    }
    const buildDir = path.join(packageDir, 'build')
    await fs.rm(buildDir, { recursive: true, force: true })
    await runProcessInherited(
      nodeGyp,
      ['rebuild', '--release', `--nodedir=${input.stagedNodeDirectory}`, ...target.extraArgs],
      { cwd: packageDir, env: buildEnv },
    )
    const builtAddon = path.join(buildDir, 'Release', target.addonFileName)
    if (!(await pathExists(builtAddon))) {
      throw new Error(`Expected rebuilt native addon at ${builtAddon}.`)
    }
    const preservedAddon = path.join(packageDir, `.${target.addonFileName}.keep`)
    await fs.rename(builtAddon, preservedAddon)
    await fs.rm(buildDir, { recursive: true, force: true })
    await fs.mkdir(path.join(buildDir, 'Release'), { recursive: true })
    await fs.rename(preservedAddon, builtAddon)
    for (const relative of target.prunedAfterBuild) {
      await fs.rm(path.join(packageDir, relative), { recursive: true, force: true })
    }
  }
}
