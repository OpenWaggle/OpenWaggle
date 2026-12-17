import * as Effect from 'effect/Effect'
import { decodeUnknownOrThrow, Schema, type SchemaType } from '@shared/schema'
import { lenientOptional, lenientRecord, nonBlankStringSchema } from '@shared/schemas/lenient'
import { isRecord } from '@shared/utils/validation'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { realPathAsStored } from '../../filesystem/real-path-as-stored'
import { readFileText } from '../../platform-file-access'
import { withFileSystem } from '../../../platform/platform-file-errors'

const MCPB_MANIFEST_LIMIT_BYTES = 1_000_000
const SUPPORTED_MANIFEST_VERSIONS = new Set(['0.3', '0.4'])
const SUPPORTED_SERVER_TYPES = new Set(['node', 'python', 'binary', 'uv'])
const DEFAULT_RUNTIME_COMMANDS: Readonly<Record<string, string>> = {
  node: 'node',
  python: 'python',
  uv: 'uv',
}
const ALLOWED_RUNTIME_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  node: ['node'],
  python: ['python', 'python3'],
  uv: ['uv'],
}

export interface McpbCachedLauncher {
  readonly command: string
  readonly args: readonly string[]
  readonly env?: Readonly<Record<string, string>>
}

const text = lenientOptional(nonBlankStringSchema)
/** Checked by the reader of each field, which names the field when it has the wrong shape. */
const checkedLater = Schema.optionalKey(Schema.Unknown)

const mcpbConfigFieldsSchema = Schema.Struct({
  command: text,
  args: checkedLater,
  env: checkedLater,
})

/** The parts of an MCPB `manifest.json` the installer reads. */
const mcpbManifestSchema = Schema.Struct({
  manifest_version: text,
  version: text,
  name: text,
  description: text,
  author: lenientOptional(Schema.Struct({ name: text })),
  server: lenientOptional(
    Schema.Struct({
      type: text,
      entry_point: text,
      mcp_config: lenientOptional(
        Schema.Struct({
          ...mcpbConfigFieldsSchema.fields,
          platform_overrides: lenientOptional(lenientRecord(mcpbConfigFieldsSchema)),
        }),
      ),
    }),
  ),
  compatibility: lenientOptional(Schema.Struct({ platforms: checkedLater })),
})

type McpbManifestSource = SchemaType<typeof mcpbManifestSchema>

interface McpbManifest {
  readonly manifestVersion: string
  readonly server: NonNullable<McpbManifestSource['server']>
  readonly source: McpbManifestSource
}

async function readManifest(root: string) {
  const manifestPath = platformPath().join(root, 'manifest.json')
  const metadata = await withFileSystem((fs) => fs.lstat(manifestPath))
  // lstat: a link is a `SymbolicLink`, never a `File`.
  if (metadata.type !== 'File' || Number(metadata.size) > MCPB_MANIFEST_LIMIT_BYTES) {
    throw new Error('MCPB manifest.json is not a bounded regular file.')
  }
  let value: unknown
  try {
    value = JSON.parse(await readFileText(manifestPath))
  } catch {
    throw new Error('MCPB manifest.json is not valid JSON.')
  }
  if (!isRecord(value)) throw new Error('MCPB manifest.json must be an object.')
  const source = decodeUnknownOrThrow(mcpbManifestSchema, value)
  const { version, server } = source
  const manifestVersion = source.manifest_version
  const requiredFields = [
    manifestVersion && SUPPORTED_MANIFEST_VERSIONS.has(manifestVersion),
    source.name,
    version,
    source.description,
    source.author?.name,
    server,
  ]
  if (requiredFields.some((field) => !field) || !manifestVersion || !version || !server) {
    throw new Error('MCPB manifest is missing required current manifest fields.')
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error('MCPB manifest version must be an exact semantic version.')
  }
  return { manifestVersion, server, source }
}

function serverLaunchDetails(manifest: McpbManifest, platform: NodeJS.Platform) {
  const { type } = manifest.server
  const declaredEntryPoint = manifest.server.entry_point
  if (!type || !declaredEntryPoint || !SUPPORTED_SERVER_TYPES.has(type)) {
    throw new Error('MCPB server requires a supported type and entry_point.')
  }
  if (type === 'uv' && manifest.manifestVersion !== '0.4') {
    throw new Error('MCPB uv servers require manifest_version 0.4.')
  }
  const entryPoint =
    type === 'binary' && platform === 'win32' && !declaredEntryPoint.endsWith('.exe')
      ? `${declaredEntryPoint}.exe`
      : declaredEntryPoint
  return { type, entryPoint }
}

async function resolveRuntimeCommand(input: {
  readonly root: string
  readonly homeDir: string
  readonly platform: NodeJS.Platform
  readonly type: string
  readonly entryPoint: string
  readonly configuredCommand?: string
}) {
  const path = platformPath()
  const defaultCommand = DEFAULT_RUNTIME_COMMANDS[input.type] ?? input.entryPoint
  const substituted = substituteManifestValue(
    input.configuredCommand ?? defaultCommand,
    input.root,
    input.homeDir,
  )
  if (input.type !== 'binary') {
    const allowed = ALLOWED_RUNTIME_COMMANDS[input.type] ?? []
    if (!allowed.includes(substituted)) {
      throw new Error(`MCPB ${input.type} package requested an unsupported runtime command.`)
    }
    return substituted
  }

  const relativeCommand = path.isAbsolute(substituted)
    ? path.relative(input.root, substituted)
    : substituted
  const windowsCommand =
    input.platform === 'win32' && !relativeCommand.endsWith('.exe')
      ? `${relativeCommand}.exe`
      : relativeCommand
  const command = safeBundlePath(input.root, windowsCommand)
  await assertCachedRegularFile(input.root, command)
  return command
}

function defaultLauncherArgs(type: string, root: string, entryPointPath: string) {
  if (type === 'uv') return ['run', '--directory', root, entryPointPath]
  return type === 'binary' ? [] : [entryPointPath]
}

function assertPlatformCompatibility(manifest: McpbManifest, platform: NodeJS.Platform) {
  const platforms = manifest.source.compatibility?.platforms
  if (platforms === undefined) return
  if (!Array.isArray(platforms) || platforms.some((candidate) => typeof candidate !== 'string')) {
    throw new Error('MCPB compatibility.platforms must be an array of platform names.')
  }
  if (!platforms.includes(platform)) {
    throw new Error(`MCPB package does not support the ${platform} platform.`)
  }
}

function safeBundlePath(root: string, relativePath: string) {
  if (platformPath().isAbsolute(relativePath) || relativePath.includes('\0')) {
    throw new Error(
      `MCPB manifest contains an unsafe bundle path: ${JSON.stringify(relativePath)}.`,
    )
  }
  const resolved = platformPath().resolve(root, relativePath)
  const relative = platformPath().relative(root, resolved)
  if (
    !relative ||
    relative.startsWith(`..${platformPath().sep}`) ||
    relative === '..' ||
    platformPath().isAbsolute(relative)
  ) {
    throw new Error(
      `MCPB manifest contains an unsafe bundle path: ${JSON.stringify(relativePath)}.`,
    )
  }
  return resolved
}

async function assertCachedRegularFile(root: string, target: string) {
  const path = platformPath()
  const metadata = await withFileSystem((fs) => fs.lstat(target))
  if (metadata.type !== 'File') {
    throw new Error(`MCPB entry point is not a regular file: ${target}.`)
  }
  // Both in the letter case the volume stores, so a link spelled in another case stays inside.
  const [realRoot, realTarget] = await runPlatformEffect(
    Effect.all([realPathAsStored(root), realPathAsStored(target)], { concurrency: 'unbounded' }),
  )
  const relative = path.relative(realRoot, realTarget)
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('MCPB entry point resolves outside the verified package cache.')
  }
}

function stringArray(value: unknown, field: string) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some((candidate) => typeof candidate !== 'string')) {
    throw new Error(`MCPB ${field} must be an array of strings.`)
  }
  return value.filter((candidate): candidate is string => typeof candidate === 'string')
}

function stringMap(value: unknown, field: string) {
  if (value === undefined) return undefined
  if (!isRecord(value) || Object.values(value).some((candidate) => typeof candidate !== 'string')) {
    throw new Error(`MCPB ${field} must contain only string values.`)
  }
  const result: Record<string, string> = {}
  for (const [name, candidate] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new Error(`MCPB ${field} contains an invalid environment variable name.`)
    }
    if (typeof candidate === 'string') result[name] = candidate
  }
  return result
}

function substituteManifestValue(value: string, root: string, homeDir: string) {
  const path = platformPath()
  const replacements: Readonly<Record<string, string>> = {
    __dirname: root,
    HOME: homeDir,
    DESKTOP: path.join(homeDir, 'Desktop'),
    DOCUMENTS: path.join(homeDir, 'Documents'),
    DOWNLOADS: path.join(homeDir, 'Downloads'),
    pathSeparator: path.sep,
    '/': path.sep,
  }
  return value.replace(/\$\{([^}]+)\}/g, (_match, name: string) => {
    const replacement = replacements[name]
    if (replacement === undefined) {
      throw new Error(
        `MCPB requires unresolved configuration ${JSON.stringify(name)}; configure it before adding the server.`,
      )
    }
    return replacement
  })
}

function resolvedMcpConfig(manifest: McpbManifest, platform: NodeJS.Platform) {
  const base = manifest.server.mcp_config
  const override = base?.platform_overrides?.[platform]
  return {
    command: override?.command ?? base?.command,
    args: stringArray(override?.args, 'platform args') ?? stringArray(base?.args, 'args'),
    env: {
      ...stringMap(base?.env, 'environment'),
      ...stringMap(override?.env, 'platform environment'),
    },
  }
}

export async function loadMcpbLauncher(input: {
  readonly root: string
  readonly homeDir: string
  readonly platform: NodeJS.Platform
}) {
  const manifest = await readManifest(input.root)
  assertPlatformCompatibility(manifest, input.platform)
  const { type, entryPoint } = serverLaunchDetails(manifest, input.platform)
  const entryPointPath = safeBundlePath(input.root, entryPoint)
  await assertCachedRegularFile(input.root, entryPointPath)
  if (type === 'uv') {
    await assertCachedRegularFile(input.root, platformPath().join(input.root, 'pyproject.toml'))
  }

  const config = resolvedMcpConfig(manifest, input.platform)
  const command = await resolveRuntimeCommand({
    root: input.root,
    homeDir: input.homeDir,
    platform: input.platform,
    type,
    entryPoint,
    ...(config.command ? { configuredCommand: config.command } : {}),
  })
  const args = (config.args ?? defaultLauncherArgs(type, input.root, entryPointPath)).map((value) =>
    substituteManifestValue(value, input.root, input.homeDir),
  )
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(config.env)) {
    env[name] = substituteManifestValue(value, input.root, input.homeDir)
  }
  return { command, args, ...(Object.keys(env).length > 0 ? { env } : {}) }
}
