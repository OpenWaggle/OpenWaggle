import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { parseBuildStandaloneHostArgs } from '../build-standalone-host'
import {
  resolveStandaloneHostPackagePlan,
  standaloneHostExternalRoots,
  standaloneHostLauncherScript,
  standaloneHostMetadataJson,
  standaloneHostPackageJson,
  standaloneHostTarballFileName,
} from '../standalone-host-layout'
import {
  isForeignPlatformPackage,
  shouldIncludeHostMainFile,
  shouldIncludeHostNodeModuleFile,
} from '../standalone-host-trim'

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

async function writeManifest(dir: string, name: string, manifest: Record<string, unknown> = {}) {
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, ...manifest }))
}

describe('standalone Host dependency closure', () => {
  it('derives Host external roots from the main build config without desktop-only packages', () => {
    const roots = standaloneHostExternalRoots()
    expect(roots).toEqual(
      expect.arrayContaining([
        '@huggingface/transformers',
        '@silvia-odwyer/photon-node',
        'better-sqlite3',
        'editorconfig',
        'heic-decode',
        'jszip',
        'lucide',
        'mammoth',
        'node-pty',
        'playwright-core',
        'quickjs-wasi',
        'sharp',
        'tesseract.js',
        'unpdf',
      ]),
    )
    for (const excluded of ['electron', 'electron-updater', '@napi-rs/keyring', 'ms']) {
      expect(roots).not.toContain(excluded)
    }
  })

  it('computes the real checkout closure including onnxruntime-node and excluding onnxruntime-web', () => {
    const plan = resolveStandaloneHostPackagePlan({
      projectRoot: process.cwd(),
      targetArch: 'x64',
    })
    expect(plan.hoisted.has('better-sqlite3')).toBe(true)
    expect(plan.hoisted.has('node-pty')).toBe(true)
    expect(plan.hoisted.has('sharp')).toBe(true)
    expect(plan.hoisted.has('onnxruntime-node')).toBe(true)
    expect(plan.hoisted.has('libheif-js')).toBe(true)
    expect(plan.hoisted.has('tesseract.js-core')).toBe(true)
    expect(plan.hoisted.has('onnxruntime-web')).toBe(false)
    expect(plan.hoisted.has('electron')).toBe(false)
    expect(plan.hoisted.has('electron-updater')).toBe(false)
    // Foreign platform optional packages (such as darwin on macOS hosts) never enter a linux-x64 plan.
    expect(plan.hoisted.has('@img/sharp-darwin-arm64')).toBe(false)
    expect(plan.hoisted.has('@img/sharp-linux-arm64')).toBe(false)
  })

  it('filters foreign platform optional deps and nests conflicting transitive versions', async () => {
    const projectRoot = await makeTempDir('ow-host-closure-')
    const bunStore = path.join(projectRoot, 'node_modules', '.bun')

    const pkgA = path.join(bunStore, 'pkg-a@1.0.0', 'node_modules', 'pkg-a')
    const pkgB = path.join(bunStore, 'pkg-b@1.0.0', 'node_modules', 'pkg-b')
    const sharedV1 = path.join(bunStore, 'shared-dep@1.0.0', 'node_modules', 'shared-dep')
    const sharedV2 = path.join(bunStore, 'shared-dep@2.0.0', 'node_modules', 'shared-dep')
    const linuxX64 = path.join(
      bunStore,
      'native-linux-x64@1.0.0',
      'node_modules',
      'native-linux-x64',
    )
    const linuxArm64 = path.join(
      bunStore,
      'native-linux-arm64@1.0.0',
      'node_modules',
      'native-linux-arm64',
    )
    const linuxMusl = path.join(
      bunStore,
      'native-linuxmusl-x64@1.0.0',
      'node_modules',
      'native-linuxmusl-x64',
    )

    await writeManifest(pkgA, 'pkg-a', {
      dependencies: { 'shared-dep': '1.0.0' },
      optionalDependencies: {
        'native-linux-x64': '1.0.0',
        'native-linux-arm64': '1.0.0',
        'native-linuxmusl-x64': '1.0.0',
        'onnxruntime-web': '1.0.0',
      },
    })
    await writeManifest(pkgB, 'pkg-b', { dependencies: { 'shared-dep': '2.0.0' } })
    await writeManifest(sharedV1, 'shared-dep')
    await writeManifest(sharedV2, 'shared-dep')
    await writeManifest(linuxX64, 'native-linux-x64')
    await writeManifest(linuxArm64, 'native-linux-arm64')
    await writeManifest(linuxMusl, 'native-linuxmusl-x64')

    // Wire isolated node_modules symlinks.
    await fs.symlink(pkgA, path.join(projectRoot, 'node_modules', 'pkg-a'))
    await fs.symlink(pkgB, path.join(projectRoot, 'node_modules', 'pkg-b'))
    await fs.symlink(sharedV1, path.join(bunStore, 'pkg-a@1.0.0', 'node_modules', 'shared-dep'))
    await fs.symlink(
      linuxX64,
      path.join(bunStore, 'pkg-a@1.0.0', 'node_modules', 'native-linux-x64'),
    )
    await fs.symlink(
      linuxArm64,
      path.join(bunStore, 'pkg-a@1.0.0', 'node_modules', 'native-linux-arm64'),
    )
    await fs.symlink(
      linuxMusl,
      path.join(bunStore, 'pkg-a@1.0.0', 'node_modules', 'native-linuxmusl-x64'),
    )
    await fs.symlink(sharedV2, path.join(bunStore, 'pkg-b@1.0.0', 'node_modules', 'shared-dep'))

    const x64Plan = resolveStandaloneHostPackagePlan({
      projectRoot,
      targetArch: 'x64',
      externals: ['pkg-a', 'pkg-b'],
    })
    expect(x64Plan.hoisted.get('native-linux-x64')).toBe(await fs.realpath(linuxX64))
    expect(x64Plan.hoisted.has('native-linux-arm64')).toBe(false)
    expect(x64Plan.hoisted.has('native-linuxmusl-x64')).toBe(false)
    expect(x64Plan.hoisted.has('onnxruntime-web')).toBe(false)
    expect(x64Plan.hoisted.get('shared-dep')).toBe(await fs.realpath(sharedV1))
    expect(x64Plan.nested).toEqual([
      {
        relativePath: 'pkg-b/node_modules/shared-dep',
        name: 'shared-dep',
        sourceDirectory: await fs.realpath(sharedV2),
      },
    ])

    const arm64Plan = resolveStandaloneHostPackagePlan({
      projectRoot,
      targetArch: 'arm64',
      externals: ['pkg-a'],
    })
    expect(arm64Plan.hoisted.get('native-linux-arm64')).toBe(await fs.realpath(linuxArm64))
    expect(arm64Plan.hoisted.has('native-linux-x64')).toBe(false)
  })

  it('classifies foreign platform packages accurately for x64 and arm64', () => {
    expect(isForeignPlatformPackage('@img/sharp-linux-x64', 'x64')).toBe(false)
    expect(isForeignPlatformPackage('@img/sharp-libvips-linux-x64', 'x64')).toBe(false)
    expect(isForeignPlatformPackage('@img/sharp-linux-arm64', 'x64')).toBe(true)
    expect(isForeignPlatformPackage('@img/sharp-linux-arm64', 'arm64')).toBe(false)
    expect(isForeignPlatformPackage('@img/sharp-linuxmusl-x64', 'x64')).toBe(true)
    expect(isForeignPlatformPackage('@img/sharp-darwin-arm64', 'arm64')).toBe(true)
    expect(isForeignPlatformPackage('@img/colour', 'x64')).toBe(false)
  })
})

describe('standalone Host file trimming and metadata', () => {
  it('excludes desktop entries, maps, declarations, and Vite metadata from app/out/main', () => {
    expect(shouldIncludeHostMainFile('host-boot.js')).toBe(true)
    expect(shouldIncludeHostMainFile('host-main.js')).toBe(true)
    expect(shouldIncludeHostMainFile('cli-boot.js')).toBe(true)
    expect(shouldIncludeHostMainFile('cli-main.js')).toBe(true)
    expect(shouldIncludeHostMainFile('jiti-module.js')).toBe(true)
    expect(shouldIncludeHostMainFile('codemode-worker.js')).toBe(true)
    expect(shouldIncludeHostMainFile('index.js')).toBe(false)
    expect(shouldIncludeHostMainFile('boot.js')).toBe(false)
    expect(shouldIncludeHostMainFile('host-main.js.map')).toBe(false)
    expect(shouldIncludeHostMainFile('host-main.d.ts')).toBe(false)
    expect(shouldIncludeHostMainFile('.vite/main-chunks.json')).toBe(false)
  })

  it('trims foreign native prebuilds, CUDA providers, and unloaded files while preserving LGPL LICENSE', () => {
    expect(
      shouldIncludeHostNodeModuleFile(
        'onnxruntime-node',
        'bin/napi-v6/linux/x64/libonnxruntime.so.1',
        'x64',
      ),
    ).toBe(true)
    expect(
      shouldIncludeHostNodeModuleFile(
        'onnxruntime-node',
        'bin/napi-v6/linux/x64/libonnxruntime_providers_cuda.so',
        'x64',
      ),
    ).toBe(false)
    expect(
      shouldIncludeHostNodeModuleFile(
        'onnxruntime-node',
        'bin/napi-v6/linux/arm64/libonnxruntime.so.1',
        'x64',
      ),
    ).toBe(false)
    expect(shouldIncludeHostNodeModuleFile('libheif-js', 'LICENSE', 'x64')).toBe(true)
    expect(shouldIncludeHostNodeModuleFile('libheif-js', 'libheif-wasm/libheif.wasm', 'x64')).toBe(
      true,
    )
    expect(
      shouldIncludeHostNodeModuleFile('libheif-js', 'libheif-wasm/libheif-bundle.js', 'x64'),
    ).toBe(false)
    expect(
      shouldIncludeHostNodeModuleFile('better-sqlite3', 'prebuilds/linux-x64.node', 'x64'),
    ).toBe(false)
    expect(
      shouldIncludeHostNodeModuleFile('node-pty', 'third_party/conpty/conpty.dll', 'x64'),
    ).toBe(false)
    expect(
      shouldIncludeHostNodeModuleFile('tesseract.js-core', 'tesseract-core-lstm.wasm', 'x64'),
    ).toBe(true)
    expect(shouldIncludeHostNodeModuleFile('tesseract.js-core', 'tesseract-core.wasm', 'x64')).toBe(
      false,
    )
    expect(shouldIncludeHostNodeModuleFile('lucide', 'dist/umd/lucide.min.js', 'x64')).toBe(true)
    expect(shouldIncludeHostNodeModuleFile('lucide', 'dist/cjs/lucide.js', 'x64')).toBe(false)
  })

  it('labels linux-x64 supported and linux-arm64 preview in standalone.json and tarball naming', () => {
    expect(standaloneHostTarballFileName('1.0.0-beta.57', 'x64')).toBe(
      'openwaggle-host-1.0.0-beta.57-linux-x64.tar.gz',
    )
    expect(standaloneHostTarballFileName('1.0.0-beta.57', 'arm64')).toBe(
      'openwaggle-host-1.0.0-beta.57-linux-arm64.tar.gz',
    )
    expect(standaloneHostPackageJson('1.0.0-beta.57')).toMatchObject({
      name: 'openwaggle',
      version: '1.0.0-beta.57',
      private: true,
    })
    expect(standaloneHostMetadataJson('1.0.0-beta.57', 'x64').supportTier).toBe('supported')
    expect(standaloneHostMetadataJson('1.0.0-beta.57', 'arm64').supportTier).toBe('preview')
  })

  it('parses CLI arguments and rejects unknown architectures or flags', () => {
    expect(parseBuildStandaloneHostArgs(['--arch', 'arm64', '--out', 'release'])).toEqual({
      arch: 'arm64',
      outDirectory: 'release',
    })
    expect(() => parseBuildStandaloneHostArgs(['--arch', 'riscv64'])).toThrow(/Unsupported/u)
    expect(() => parseBuildStandaloneHostArgs(['--unknown'])).toThrow(/Unknown argument/u)
  })
})

describe('standalone Host POSIX sh launcher', () => {
  it('is valid POSIX sh, passes --expose-gc and cli-boot.js, and resolves symlinks and spaces', async () => {
    const script = standaloneHostLauncherScript()
    expect(script.startsWith('#!/bin/sh\n')).toBe(true)
    expect(script).toContain('--expose-gc')
    expect(script).toContain('app/out/main/cli-boot.js')

    const sandbox = await makeTempDir('ow-launcher test-')
    const versionDir = path.join(sandbox, 'host installs', '1.0.0 beta')
    await fs.mkdir(path.join(versionDir, 'bin'), { recursive: true })
    await fs.mkdir(path.join(versionDir, 'node', 'bin'), { recursive: true })
    await fs.mkdir(path.join(versionDir, 'app', 'out', 'main'), { recursive: true })

    const launcherPath = path.join(versionDir, 'bin', 'openwaggle')
    await fs.writeFile(launcherPath, script, 'utf8')
    await fs.chmod(launcherPath, 0o755)
    // Syntax check with POSIX sh.
    await execFile('/bin/sh', ['-n', launcherPath])

    // Stub node executable that prints each received argument on its own line.
    const fakeNode = path.join(versionDir, 'node', 'bin', 'node')
    await fs.writeFile(fakeNode, '#!/bin/sh\nprintf "%s\\n" "$@"\n', 'utf8')
    await fs.chmod(fakeNode, 0o755)

    // Chain symlinks: user-bin/openwaggle -> ../host installs/current/bin/openwaggle -> 1.0.0 beta
    await fs.symlink('1.0.0 beta', path.join(sandbox, 'host installs', 'current'))
    await fs.mkdir(path.join(sandbox, 'user-bin'), { recursive: true })
    const userBinLink = path.join(sandbox, 'user-bin', 'openwaggle')
    await fs.symlink('../host installs/current/bin/openwaggle', userBinLink)

    const { stdout } = await execFile(userBinLink, ['host', 'run', '--flag with space'])
    const expectedCliBoot = path.join(
      await fs.realpath(versionDir),
      'app',
      'out',
      'main',
      'cli-boot.js',
    )
    expect(stdout.trim().split('\n')).toEqual([
      '--expose-gc',
      expectedCliBoot,
      'host',
      'run',
      '--flag with space',
    ])
  })
})
