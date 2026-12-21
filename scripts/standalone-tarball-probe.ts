/**
 * Isolated environment builder and bundled-Node runtime probe for `scripts/standalone-tarball-smoke.ts`.
 * Dependency-free on purpose so the release verifier can run it with plain Node or Bun.
 */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { assertInstalledDocsBundle } from './standalone-tarball-docs.ts'

const execFile = promisify(execFileCallback)

const PROBE_TIMEOUT_MS = 60_000
const PROBE_MAX_BUFFER_BYTES = 16 * 1024 * 1024
const EXECUTABLE_BIT_MASK = 0o111

/** Minimal POSIX utilities exposed on the smoke's PATH (never `node`, `electron`, or `bun`). */
const ALLOWED_PATH_TOOLS = [
  'sh',
  'readlink',
  'dirname',
  'basename',
  'pwd',
  'env',
  'true',
  'false',
  'git',
] as const

const SYSTEM_BIN_DIRS = ['/usr/bin', '/bin'] as const

export interface StandaloneMetadata {
  readonly kind: string
  readonly version: string
  readonly platform: string
  readonly arch: string
  readonly nodeVersion: string
  readonly supportTier: string
  /** The Build channel the bundles baked, as the builder recorded it. */
  readonly buildChannel: string
  /** The roots the Host must resolve from `app/` (scripts/standalone-host-closure.ts). */
  readonly requiredPackages: readonly string[]
}

async function isExecutableFile(filePath: string) {
  return fs
    .stat(filePath)
    .then((stat) => stat.isFile() && (stat.mode & EXECUTABLE_BIT_MASK) !== 0)
    .catch(() => false)
}

/**
 * Builds a minimal PATH directory containing only POSIX tools and no `node`, `nodejs`,
 * `electron`, or `bun`, proving the extracted tarball runs completely standalone.
 */
export async function createIsolatedSmokePath(binDirectory: string) {
  await fs.mkdir(binDirectory, { recursive: true })
  for (const tool of ALLOWED_PATH_TOOLS) {
    for (const systemDir of SYSTEM_BIN_DIRS) {
      const candidate = path.join(systemDir, tool)
      if (!(await isExecutableFile(candidate))) continue
      await fs.symlink(candidate, path.join(binDirectory, tool))
      break
    }
  }
  return binDirectory
}

/**
 * No `OPENWAGGLE_USER_DATA_DIR`: the Host resolves its default state root under the isolated
 * `XDG_CONFIG_HOME`, which is how the smoke reads the Build channel the bundle baked.
 */
export async function createIsolatedSmokeEnvironment(workDirectory: string) {
  const binDirectory = path.join(workDirectory, 'isolated-bin')
  const homeDirectory = path.join(workDirectory, 'home')
  const tmpDirectory = path.join(workDirectory, 'tmp')
  const hostTmpDirectory = path.join(workDirectory, 'host-tmp')
  await Promise.all([
    fs.mkdir(homeDirectory, { recursive: true }),
    fs.mkdir(tmpDirectory, { recursive: true }),
    fs.mkdir(hostTmpDirectory, { recursive: true }),
  ])
  const isolatedPath = await createIsolatedSmokePath(binDirectory)
  const env: NodeJS.ProcessEnv = {
    PATH: isolatedPath,
    HOME: homeDirectory,
    TMPDIR: tmpDirectory,
    XDG_CONFIG_HOME: path.join(homeDirectory, '.config'),
    XDG_DATA_HOME: path.join(homeDirectory, '.local', 'share'),
    XDG_STATE_HOME: path.join(homeDirectory, '.local', 'state'),
    XDG_CACHE_HOME: path.join(homeDirectory, '.cache'),
    OPENWAGGLE_HOST_TMPDIR: hostTmpDirectory,
  }
  return env
}

export async function assertNoHostNodeOrElectronOnPath(env: NodeJS.ProcessEnv) {
  for (const forbidden of ['node', 'nodejs', 'electron', 'bun']) {
    const found = await execFile('/bin/sh', ['-c', `command -v ${forbidden}`], { env })
      .then((result) => result.stdout.trim())
      .catch(() => '')
    if (found.length > 0) {
      throw new Error(`Isolated smoke PATH unexpectedly exposes ${forbidden} at ${found}.`)
    }
  }
}

function readRequiredStringField(fields: ReadonlyMap<string, unknown>, key: string) {
  const value = fields.get(key)
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`app/standalone.json is missing string field ${key}.`)
  }
  return value
}

function readRequiredPackages(fields: ReadonlyMap<string, unknown>) {
  const value = fields.get('requiredPackages')
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((name) => typeof name === 'string' && name.length > 0)
  ) {
    throw new Error('app/standalone.json is missing a non-empty requiredPackages list.')
  }
  const names: readonly string[] = value
  return names
}

export async function readStandaloneMetadata(rootDirectory: string) {
  const raw = await fs.readFile(path.join(rootDirectory, 'app', 'standalone.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('app/standalone.json must be a JSON object.')
  }
  const fields = new Map<string, unknown>(Object.entries(parsed))
  const kind = readRequiredStringField(fields, 'kind')
  if (kind !== 'standalone-host') {
    throw new Error(`Unexpected standalone.json kind: ${kind}.`)
  }
  return {
    kind,
    version: readRequiredStringField(fields, 'version'),
    platform: readRequiredStringField(fields, 'platform'),
    arch: readRequiredStringField(fields, 'arch'),
    nodeVersion: readRequiredStringField(fields, 'nodeVersion'),
    supportTier: readRequiredStringField(fields, 'supportTier'),
    buildChannel: readRequiredStringField(fields, 'buildChannel'),
    requiredPackages: readRequiredPackages(fields),
  } satisfies StandaloneMetadata
}

/** The shipped extension list copy (ADR 0096): format 1 with an `entries` list, empty or not. */
async function assertExtensionListSnapshot(filePath: string) {
  const raw = await fs.readFile(filePath, 'utf8').catch(() => undefined)
  if (raw === undefined) throw new Error('The tarball has no extensions-directory.json.')
  const list: unknown = JSON.parse(raw)
  if (member(list, 'formatVersion') !== 1 || !Array.isArray(member(list, 'entries'))) {
    throw new Error('extensions-directory.json is not a format 1 extension list.')
  }
}

export async function verifyTarballResources(rootDirectory: string) {
  await assertInstalledDocsBundle(path.join(rootDirectory, 'openwaggle-docs'))
  await assertExtensionListSnapshot(path.join(rootDirectory, 'extensions-directory.json'))
  const notices = await fs.readFile(path.join(rootDirectory, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  if (notices.trim().length === 0) {
    throw new Error('THIRD_PARTY_NOTICES.md is empty.')
  }
}

/** The probe module the tarball's own Node runs by path (Node strips its types). */
const RUNTIME_PROBE_MODULE = fileURLToPath(
  new URL('./standalone-tarball-runtime-probe.ts', import.meta.url),
)

/**
 * Runs `scripts/standalone-tarball-runtime-probe.ts` on `executable` in `mode`; throws with the
 * probe's own message when it fails.
 */
export async function runTarballProbe(input: {
  readonly executable: string
  readonly mode: 'resolve' | 'runtime'
  readonly rootDirectory: string
  readonly expectedNodeVersion?: string
  readonly requiredPackages: readonly string[]
  readonly env: NodeJS.ProcessEnv
}) {
  const modeArgs: readonly string[] =
    input.mode === 'runtime' ? [input.expectedNodeVersion ?? ''] : []
  try {
    const { stdout } = await execFile(
      input.executable,
      [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        RUNTIME_PROBE_MODULE,
        input.mode,
        path.resolve(input.rootDirectory),
        ...modeArgs,
        JSON.stringify(input.requiredPackages),
      ],
      { env: input.env, timeout: PROBE_TIMEOUT_MS, maxBuffer: PROBE_MAX_BUFFER_BYTES },
    )
    return stdout.trim()
  } catch (error) {
    const stderr = member(error, 'stderr')
    throw new Error(
      `The standalone Host ${input.mode} probe failed: ${typeof stderr === 'string' && stderr.trim() ? stderr.trim() : String(error)}`,
      { cause: error },
    )
  }
}

function member(target: unknown, key: string) {
  if (typeof target !== 'object' || target === null) return undefined
  const value: unknown = Reflect.get(target, key)
  return value
}
