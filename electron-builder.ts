import {
  CANONICAL_EXECUTABLE_NAME,
  resolveBuildIdentity,
  resolveIconBasePath,
  resolveMacIconPath,
  resolveUrlSchemeProtocols,
} from './scripts/build-identity'
import { removeUnusedChromiumFiles } from './scripts/electron-builder-after-pack'
import {
  forceIncludePiPackageAsset,
  PI_PACKAGE_ASSET_FILE_PATTERNS,
} from './scripts/electron-builder-pi-assets'
import { foreignNativePrebuildExclusions } from './scripts/electron-builder-native-prebuilds'
import {
  unshippedPackagePatterns,
  UNUSED_RUNTIME_FILE_PATTERNS,
} from './scripts/electron-builder-runtime-trim'
import { resolveMacSigning } from './scripts/mac-signing'
import { packagedRuntimePackages } from './scripts/packaged-runtime-packages'
import { SUPPORTED_PLATFORM_FLOOR } from './scripts/supported-platform-floor'
import { mainExternalPackages } from './scripts/vite/main-externals'
import { UNPACKED_MAIN_ENTRY_FILES } from './scripts/vite/main-worker-entries'

/**
 * electron-builder configuration as a function (see docs/adr/0032). The Build
 * identity — name, appId, icon — is resolved once here from the build context.
 * productName does not decide userData: every release channel shares the
 * canonical `openwaggle` userData directory, and only dev builds rename the app
 * to isolate theirs (src/main/apply-build-identity.ts). electron-builder loads
 * `.ts` config via jiti and consumes this default export; it validates the shape
 * at runtime. Left untyped: electron-builder re-exports its `Configuration` type
 * from the transitive `app-builder-lib`, which does not resolve under this repo's
 * module resolution. Replaces the former static electron-builder.yml.
 */
const identity = resolveBuildIdentity()
// The production packages the main bundle already contains (scripts/packaged-runtime-packages.ts).
const { unshipped } = packagedRuntimePackages(process.cwd(), [...mainExternalPackages()])
const buildResourcesDir = 'build'

const stableIcons = {
  win: 'build/icon.ico',
  linux: 'build/icon.png',
}
const channelIcon = resolveIconBasePath(identity.channel, buildResourcesDir)
const icons = {
  // Every channel has its own generated rounded-square macOS icon (scripts/generate-macos-icons.ts).
  mac: resolveMacIconPath(identity.channel, buildResourcesDir),
  ...(identity.channel === 'stable' ? stableIcons : { win: channelIcon, linux: channelIcon }),
}

const config = {
  appId: identity.appId,
  productName: identity.productName,
  // Canonical across every channel so the packaged bundle/executable names never
  // change (release verification, packaged-app smoke, install.sh, the NSIS shim
  // and the Homebrew cask all reference "OpenWaggle"). Channels differ by display
  // name (productName → CFBundleName) and icon, not by executable name. (ADR 0032)
  executableName: CANONICAL_EXECUTABLE_NAME,
  // Packaging rebuilds native dependencies once per target architecture. Always
  // compile patched node-pty sources instead of accepting its upstream prebuilds.
  buildDependenciesFromSource: true,
  directories: {
    buildResources: buildResourcesDir,
  },
  // zip at 7-Zip's highest level and an LZMA DMG (ULMO, patches/dmg-builder); the AppImage stays
  // gzip (`appImage` below). The Windows installer keeps electron-builder's differential-update
  // payload (1 MB LZMA blocks) either way.
  compression: 'maximum',
  // SwiftShader, which Chromium no longer falls back to (scripts/electron-builder-after-pack.ts).
  afterPack: removeUnusedChromiumFiles,
  // Session links (`openwaggle://sessions/<id>`, ADR 0056). Release channels only.
  protocols: resolveUrlSchemeProtocols(identity.channel),
  publish: {
    provider: 'github',
    owner: 'OpenWaggle',
    repo: 'OpenWaggle',
    // GitHub does not infer this from the package prerelease identifier.
    channel: identity.channel === 'stable' ? 'latest' : identity.channel,
  },
  // sharp dlopens libvips (libvips-cpp.so on Linux) from its native package; a
  // dlopen cannot read a shared library trapped inside app.asar, so unpack them.
  // electron-builder drops every module's top-level README and examples; Pi's are model-facing.
  onNodeModuleFile: forceIncludePiPackageAsset,
  asarUnpack: [
    '**/node_modules/sharp/**',
    '**/node_modules/@img/**',
    // Pi's workers beside the main bundle and the wasm they run (codemode QuickJS, image Photon).
    'out/main/codemode-worker.js',
    'out/main/image-resize-worker.js',
    // Main entries the user's own Node runs (the MCP package-runner probe), which cannot read app.asar.
    ...UNPACKED_MAIN_ENTRY_FILES,
    '**/node_modules/quickjs-wasi/**',
    '**/node_modules/@silvia-odwyer/photon-node/**',
    // The Session Host runs playwright-core's installer to download its headless browser
    // (ADR 0094); it and the download child it forks read their own files by path.
    '**/node_modules/playwright-core/**',
  ],
  files: [
    'out/main/**/*',
    'out/preload/**/*',
    'out/renderer/**/*',
    'node_modules/**/*',
    'package.json',
    // Declarations are never needed at runtime; this also guarantees stray tsc
    // output (e.g. test fixtures) can never be packaged into the app.
    '!out/**/*.d.ts',
    // Hidden source maps of the minified bundles: kept as release artifacts, never shipped.
    '!out/**/*.map',
    // The renderer build manifest only feeds the bundle checks and budgets (scripts/perf-gate/build-metrics.ts).
    '!out/renderer/.vite/**/*',
    '!out/main/.vite/**/*',
    // The standalone build's commands on Node (ADR 0095): the desktop app runs its own.
    '!out/main/cli-main.js',
    '!out/main/cli-boot.js',
    '!**/.vscode/*',
    '!src/*',
    '!tests/**/*',
    '!fixtures/**/*',
    '!packages/**/*',
    '!scripts/**/*',
    '!electron.vite.config.*',
    '!{.eslintignore,.eslintrc.cjs,.prettierignore,.prettierrc.yaml,dev-app-update.yml,CHANGELOG.md,README.md}',
    '!tsconfig*.json',
    // Exclude non-runtime files from node_modules to reduce asar size
    '!node_modules/**/@types',
    '!node_modules/**/*.d.ts',
    '!node_modules/**/*.d.mts',
    '!node_modules/**/*.map',
    '!node_modules/**/README*',
    '!node_modules/**/CHANGELOG*',
    '!node_modules/**/LICENSE*',
    // The LGPL-3.0 text of libheif-js, which the app loads to decode HEIC, has to travel with the
    // library it covers (THIRD_PARTY_NOTICES.md, ADR 0068).
    'node_modules/**/libheif-js/LICENSE',
    '!node_modules/**/.github',
    '!node_modules/**/docs',
    '!node_modules/**/test',
    '!node_modules/**/tests',
    '!node_modules/**/__tests__',
    '!node_modules/**/examples',
    '!node_modules/**/.eslintrc*',
    '!node_modules/**/.prettierrc*',
    '!node_modules/**/tsconfig.json',
    // Workspace packages are followed through node_modules; ship their built/runtime surface only.
    '!node_modules/@openwaggle/*/src/**/*',
    '!node_modules/@openwaggle/*/tsconfig*.json',
    // onnxruntime-web, SQLite sources, tesseract browser builds (scripts/electron-builder-runtime-trim.ts).
    ...UNUSED_RUNTIME_FILE_PATTERNS,
    // Packages inlined into the main bundle, apart from files they read from their directory.
    ...unshippedPackagePatterns(unshipped),
    // Pi reads its README, docs (codemode points the model at docs/codemode.md) and examples from
    // its package directory; keep them although other packages' docs are excluded above.
    ...PI_PACKAGE_ASSET_FILE_PATTERNS,
    // Native prebuilds for other platforms and architectures (scripts/electron-builder-native-prebuilds.ts).
    ...foreignNativePrebuildExclusions(),
  ],
  extraResources: [
    // Ship the channel icon as the runtime icon resource so the Windows/Linux
    // window icon matches the channel, not just the packaged bundle icon
    // (docs/adr/0032). Packaged macOS builds take their Dock icon from the bundle.
    { from: channelIcon, to: 'icon.png' },
    { from: 'build/openwaggle-docs', to: 'openwaggle-docs' },
    { from: 'scripts/install.sh', to: 'openwaggle-install.sh' },
    // The AppImage Session Host launcher the app reads at launch (ADR 0090).
    { from: 'scripts/appimage-session-host.sh', to: 'appimage-session-host.sh' },
    // MIT notices for code adapted from other projects (generated Session titles, ADR 0043).
    { from: 'THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
    // The extension list Browse reads offline, refreshed by `bun run extensions:snapshot` (ADR 0095).
    { from: 'build/extensions-directory.json', to: 'extensions-directory.json' },
  ],
  mac: {
    // Release builds sign with the Developer ID certificate in CSC_LINK and notarize with the
    // APPLE_* credentials; dev builds stay unsigned. RC and Stable fail closed without both.
    ...resolveMacSigning(identity.channel),
    icon: icons.mac,
    // LSMinimumSystemVersion: the oldest macOS that can launch the app (Electron's floor), below the
    // supported 13.4 so an auto-updated install between the two still opens. The update metadata
    // carries the same floor (scripts/supported-platform-floor.ts, prepare-update-channel-metadata.ts).
    minimumSystemVersion: SUPPORTED_PLATFORM_FLOOR.macos.launchVersion,
    // Keep artifact filenames keyed to the lowercase package name (not the
    // channel-specific productName) so install.sh and release verification match.
    artifactName: '${name}-${version}-${arch}.${ext}',
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    target: ['dmg', 'zip'],
    // The Session Host and `openwaggle` commands run this bundle's executable too. As an agent
    // app (no Dock tile) they start outside the Dock; otherwise macOS adds a second OpenWaggle
    // tile while the Host starts. The desktop app joins the Dock itself (joinDockAsDesktopApp).
    extendInfo: {
      LSUIElement: true,
    },
  },
  // Sign the DMG itself; the dmg-builder patch then notarizes and staples it (an unsigned build
  // skips both). Before 1.0.0-rc.1 only the app inside the DMG was signed and notarized.
  dmg: {
    sign: true,
  },
  win: {
    icon: icons.win,
    artifactName: '${name}-${version}-${arch}.${ext}',
    target: [{ target: 'nsis', arch: ['x64'] }],
  },
  nsis: {
    include: 'build/installer.nsh',
  },
  // `maximum` alone would make the AppImage's squashfs xz with 1 MB blocks: 23% smaller, but every
  // read through its FUSE mount decompresses a whole block, and the app then took 65 s to show its
  // window on Ubuntu 24.04 instead of 2 s.
  appImage: {
    compression: 'gzip',
  },
  linux: {
    icon: icons.linux,
    artifactName: '${name}-${version}-${arch}.${ext}',
    // Keep the Linux executable lowercase (the pre-existing default from the
    // package name). The top-level executableName "OpenWaggle" pins the macOS
    // bundle/binary and the Windows exe, but on Linux the packaged binary,
    // install.sh, and packaged-app smoke all expect lowercase `openwaggle`.
    executableName: 'openwaggle',
    target: [{ target: 'AppImage', arch: ['x64'] }],
  },
}

export default config
