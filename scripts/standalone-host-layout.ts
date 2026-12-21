/**
 * Names, metadata, and the POSIX launcher of the standalone Linux Session Host tarball
 * (ADR 0095). Its `app/node_modules` closure is `scripts/standalone-host-closure.ts`.
 */
import type { BuildChannel } from '../src/shared/types/build-identity'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../src/main/application-cli-arguments'
import { CLI_BOOT_FILE_NAME } from '../src/main/host-main-file'
import { STANDALONE_HOST_NODE_VERSION, type StandaloneHostArch } from './standalone-host-node'

/** Resources copied beside `app/`, where the Host reads `dirname(appRoot)/<resource>`. */
export const STANDALONE_HOST_RESOURCES = [
  { from: 'build/openwaggle-docs', to: 'openwaggle-docs' },
  { from: 'THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
  // The extension list the Host reads offline (ADR 0096), beside `app/` like the docs, where
  // packagedResourcesDirectory() (src/main/packaged-resources.ts) finds both.
  { from: 'build/extensions-directory.json', to: 'extensions-directory.json' },
] as const

export function standaloneHostRootName(version: string, arch: StandaloneHostArch) {
  return `openwaggle-host-${version}-linux-${arch}`
}

export function standaloneHostTarballFileName(version: string, arch: StandaloneHostArch) {
  return `${standaloneHostRootName(version, arch)}.tar.gz`
}

function standaloneHostSupportTier(arch: StandaloneHostArch) {
  return arch === 'x64' ? ('supported' as const) : ('preview' as const)
}

export function standaloneHostPackageJson(version: string) {
  return {
    name: 'openwaggle',
    version,
    description: 'OpenWaggle standalone Session Host',
    license: 'GPL-3.0-only',
    private: true,
  }
}

/**
 * `app/standalone.json`. `requiredPackages` are the closure's required roots, which the tarball
 * smoke resolves from `app/` (scripts/standalone-host-closure.ts). `buildChannel` is the channel the
 * bundles baked: the builder resolves it as electron-vite did (scripts/build-identity.ts), from the
 * same job's `OPENWAGGLE_RELEASE_CHANNEL`, and the smoke compares it with `--expect-channel`.
 */
export function standaloneHostMetadataJson(
  version: string,
  arch: StandaloneHostArch,
  requiredPackages: readonly string[],
  buildChannel: BuildChannel,
) {
  return {
    kind: 'standalone-host',
    version,
    platform: 'linux',
    arch,
    nodeVersion: STANDALONE_HOST_NODE_VERSION,
    supportTier: standaloneHostSupportTier(arch),
    buildChannel,
    requiredPackages: [...requiredPackages],
  }
}

/**
 * Generates the POSIX `#!/bin/sh` launcher installed at `bin/openwaggle`.
 * Resolves symlinks portably (for `~/.local/bin/openwaggle -> .../current/bin/openwaggle`) and
 * `exec`s the bundled Node with `--expose-gc` so `host run` receives signals directly and can
 * reclaim heap while idle.
 */
export function standaloneHostLauncherScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    '',
    'SELF=$0',
    'case "$SELF" in',
    '  */*) ;;',
    '  *)',
    '    FOUND=$(command -v -- "$SELF" 2>/dev/null || true)',
    '    if [ -n "$FOUND" ]; then',
    '      SELF=$FOUND',
    '    fi',
    '    ;;',
    'esac',
    '',
    'while [ -L "$SELF" ]; do',
    '  case "$SELF" in',
    '    */*) DIR=${SELF%/*}; [ -z "$DIR" ] && DIR=/ ;;',
    '    *) DIR=. ;;',
    '  esac',
    '  DIR=$(CDPATH=\'\' cd -- "$DIR" && pwd)',
    '  TARGET=$(readlink "$SELF")',
    '  case "$TARGET" in',
    '    /*) SELF=$TARGET ;;',
    '    *) SELF="$DIR/$TARGET" ;;',
    '  esac',
    'done',
    '',
    'case "$SELF" in',
    '  */*) BIN_DIR=${SELF%/*}; [ -z "$BIN_DIR" ] && BIN_DIR=/ ;;',
    '  *) BIN_DIR=. ;;',
    'esac',
    'BIN_DIR=$(CDPATH=\'\' cd -- "$BIN_DIR" && pwd -P)',
    'ROOT_DIR=$(CDPATH=\'\' cd -- "$BIN_DIR/.." && pwd -P)',
    '',
    `exec "$ROOT_DIR/node/bin/node" ${HOST_NODE_EXPOSE_GC_OPTION} "$ROOT_DIR/app/out/main/${CLI_BOOT_FILE_NAME}" "$@"`,
    '',
  ].join('\n')
}
