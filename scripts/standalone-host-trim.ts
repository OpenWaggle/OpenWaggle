/**
 * Pure file and platform-package filters for the standalone Linux Session Host tarball (ADR 0095).
 * Mirrors `scripts/electron-builder-runtime-trim.ts` and
 * `scripts/electron-builder-native-prebuilds.ts` so the tarball ships only Linux runtime files for
 * its target architecture.
 */
import path from 'node:path'
import { isNativePackageFor } from './packaged-native-dependencies'
import type { StandaloneHostArch } from './standalone-host-node'
import { MAIN_WORKER_ENTRIES } from './vite/main-worker-entries'

const DESKTOP_ONLY_MAIN_FILES: ReadonlySet<string> = new Set([
  'boot.js',
  'index.js',
  ...MAIN_WORKER_ENTRIES.filter((entry) => entry.kind === 'isolated-world').map(
    (entry) => entry.fileName,
  ),
])

const ANY_PLATFORM_PACKAGE =
  /-(?:darwin|linux|linuxmusl|win32|freebsd|webcontainers)-(?:x64|arm64|ia32|arm|ppc64|s390x|riscv64|loong64|wasm32)(?:-[a-z0-9]+)?$/u

const IGNORED_NODE_MODULE_SEGMENTS: ReadonlySet<string> = new Set([
  '@types',
  '.github',
  'test',
  'tests',
  '__tests__',
  'docs',
  'examples',
])

const UNLOADED_TESSERACT_CORES = /^tesseract-core(?:-simd|-relaxedsimd|-simd-lstm)?\.(?:js|wasm)$/u

const LIBHEIF_DROPPED_FILES: ReadonlySet<string> = new Set([
  'index.js',
  'wasm.js',
  'wasm-bundle.js',
  'libheif-wasm/libheif-bundle.js',
  'libheif-wasm/libheif-bundle.mjs',
  'libheif-wasm/libheif.d.ts',
])

const UNDERSCORE_KEPT_FILES: ReadonlySet<string> = new Set([
  'package.json',
  'underscore-node.cjs',
  'underscore-node-f.cjs',
])

const TRANSFORMERS_KEPT_DIST_FILES: ReadonlySet<string> = new Set([
  'dist/transformers.node.cjs',
  'dist/transformers.node.mjs',
])

const ONNX_DROPPED_PROVIDERS: ReadonlySet<string> = new Set([
  'libonnxruntime_providers_cuda.so',
  'libonnxruntime_providers_tensorrt.so',
])

type PackageTrimRule = (relativePosixPath: string, targetArch: StandaloneHostArch) => boolean

const PACKAGE_TRIM_RULES = new Map<string, PackageTrimRule>([
  ['lucide', (rel) => rel !== 'package.json' && rel !== 'dist/umd/lucide.min.js'],
  [
    '@huggingface/transformers',
    (rel) =>
      rel.startsWith('src/') ||
      rel.startsWith('types/') ||
      (rel.startsWith('dist/') && !TRANSFORMERS_KEPT_DIST_FILES.has(rel)),
  ],
  ['heic-decode', (rel) => rel === 'index.js'],
  ['libheif-js', (rel) => LIBHEIF_DROPPED_FILES.has(rel) || rel.startsWith('libheif/')],
  ['underscore', (rel) => !UNDERSCORE_KEPT_FILES.has(rel)],
  ['zlibjs', (rel) => rel.startsWith('bin/') && rel !== 'bin/node-zlib.js'],
  ['tesseract.js-core', (rel) => rel.endsWith('.wasm.js') || UNLOADED_TESSERACT_CORES.test(rel)],
  ['playwright-core', (rel) => rel.startsWith('lib/vite/')],
  [
    'onnxruntime-node',
    (rel, arch) => {
      if (!rel.startsWith('bin/napi-v6/')) return false
      if (!rel.startsWith(`bin/napi-v6/linux/${arch}/`)) return true
      return ONNX_DROPPED_PROVIDERS.has(path.posix.basename(rel))
    },
  ],
  ['better-sqlite3', (rel) => rel.startsWith('prebuilds/')],
  ['node-pty', (rel) => rel.startsWith('prebuilds/') || rel.startsWith('third_party/')],
])

/** Whether `packageName` targets a different OS, architecture, or libc than `linux-<arch>`. */
export function isForeignPlatformPackage(packageName: string, targetArch: StandaloneHostArch) {
  if (!ANY_PLATFORM_PACKAGE.test(packageName)) return false
  return !isNativePackageFor(packageName, 'linux', targetArch)
}

function isIgnoredGenericFile(relativePosixPath: string) {
  const segments = relativePosixPath.split('/')
  if (segments.some((segment) => IGNORED_NODE_MODULE_SEGMENTS.has(segment))) return true
  const base = segments[segments.length - 1] ?? ''
  return (
    base.endsWith('.d.ts') ||
    base.endsWith('.d.mts') ||
    base.endsWith('.map') ||
    base === 'tsconfig.json' ||
    base.startsWith('.eslintrc') ||
    base.startsWith('.prettierrc') ||
    base.startsWith('README') ||
    base.startsWith('CHANGELOG') ||
    base.startsWith('LICENSE')
  )
}

/** Whether a file inside `packageName` should be copied into the standalone Host's `node_modules`. */
export function shouldIncludeHostNodeModuleFile(
  packageName: string,
  relativePosixPath: string,
  targetArch: StandaloneHostArch,
) {
  // LGPL-3.0 text travels with libheif-js (THIRD_PARTY_NOTICES.md, ADR 0068).
  if (packageName === 'libheif-js' && relativePosixPath === 'LICENSE') return true
  if (isIgnoredGenericFile(relativePosixPath)) return false
  const packageRule = PACKAGE_TRIM_RULES.get(packageName)
  return packageRule === undefined ? true : !packageRule(relativePosixPath, targetArch)
}

/** Whether a file under `out/main/` ships in the standalone Host tarball. */
export function shouldIncludeHostMainFile(relativePosixPath: string) {
  if (relativePosixPath.startsWith('.vite/') || relativePosixPath === '.vite') return false
  if (relativePosixPath.endsWith('.map') || relativePosixPath.endsWith('.d.ts')) return false
  return !DESKTOP_ONLY_MAIN_FILES.has(relativePosixPath)
}
