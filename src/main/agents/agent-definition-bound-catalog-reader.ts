import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import {
  fileIdentityOf,
  fileIdentityText,
  sameFileIdentity,
} from '../adapters/filesystem/file-identity'
import { openPinnedDirectory } from '../adapters/protected-files/protected-files'
import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { getSafeChildEnv } from '../env'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import {
  type AgentDefinitionCatalogReaderJob,
  MAX_DEFINITION_BYTES,
} from './agent-definition-catalog-reader-job'
import { withFileSystem } from '../platform/platform-file-errors'

const MAX_CATALOG_OUTPUT_BYTES = 96 * 1024 * 1024
/** The reader entry the main build emits beside the main bundle (process-entries/agent-definition-catalog-reader-entry.ts). */
const CATALOG_READER_ENTRY = processEntryPaths.agentDefinitionCatalogReader()

export interface BoundAgentDefinitionSource {
  readonly name: string
  readonly markdown: string
}

/** The environment the catalog reader starts with, before spawnChildScript adds the runtime's own
 * variable: no secret reaches it. */
export function agentDefinitionCatalogChildEnvironment() {
  return getSafeChildEnv()
}

function filesystemCode(error: unknown) {
  return error instanceof Error && 'code' in error ? error.code : undefined
}

/** The directory's stat and its real path, read in one run. */
function statAndRealPath(directory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* Effect.all([fs.stat(directory), realPathAsStored(directory)], {
        concurrency: 'unbounded',
      })
    }),
  )
}

function isOutside(canonicalRoot: string, canonicalDirectory: string) {
  const paths = platformPath()
  const confined = paths.relative(canonicalRoot, canonicalDirectory)
  return confined.startsWith('..') || paths.isAbsolute(confined)
}

async function bindWindowsCatalogDirectory(current: string, canonicalRoot: string) {
  const [bound, [visible, canonicalDirectory]] = await Promise.all([
    withFileSystem((fs) => fs.lstat(current)),
    statAndRealPath(current),
  ])
  const identity = fileIdentityOf(bound)
  if (
    bound.type !== 'Directory' ||
    !sameFileIdentity(identity, fileIdentityOf(visible)) ||
    isOutside(canonicalRoot, canonicalDirectory)
  ) {
    throw new Error('Agent definition catalog directory changed outside its selected scope.')
  }
  return { path: current, identity: fileIdentityText(identity) }
}

async function bindDescriptorCatalogDirectory(current: string, canonicalRoot: string) {
  const handle = await openPinnedDirectory(current)
  try {
    const [bound, [visible, canonicalDirectory]] = await Promise.all([
      handle.status(),
      statAndRealPath(current),
    ])
    if (
      !sameFileIdentity(bound, fileIdentityOf(visible)) ||
      isOutside(canonicalRoot, canonicalDirectory)
    ) {
      throw new Error('Agent definition catalog directory changed outside its selected scope.')
    }
    return { path: current, identity: fileIdentityText(bound) }
  } finally {
    await handle.close()
  }
}

async function confinedDirectory(input: {
  readonly root: string
  readonly directory: string
  readonly platform: NodeJS.Platform
}) {
  const paths = platformPath()
  let canonicalRoot: string
  try {
    canonicalRoot = await runPlatformEffect(realPathAsStored(input.root))
  } catch (error) {
    if (filesystemCode(error) === 'ENOENT') return undefined
    throw error
  }
  const relative = paths.relative(paths.resolve(input.root), paths.resolve(input.directory))
  if (relative.startsWith('..') || paths.isAbsolute(relative)) {
    throw new Error('Agent definition catalog directory is outside its selected scope.')
  }
  let current = canonicalRoot
  for (const component of relative.split(paths.sep).filter(Boolean)) {
    current = paths.join(current, component)
    const entry = current
    let stats: FileSystem.File.Info
    try {
      stats = await withFileSystem((fs) => fs.lstat(entry))
    } catch (error) {
      if (filesystemCode(error) === 'ENOENT') return undefined
      throw error
    }
    if (stats.type !== 'Directory') {
      throw new Error('Agent definition catalog directories must not be symbolic links.')
    }
  }
  return input.platform === 'win32'
    ? bindWindowsCatalogDirectory(current, canonicalRoot)
    : bindDescriptorCatalogDirectory(current, canonicalRoot)
}

async function readChildOutput(child: ReturnType<typeof spawnChildScript>) {
  const chunks: Buffer[] = []
  let bytes = 0
  child.stdout?.on('data', (chunk: Buffer) => {
    bytes += chunk.byteLength
    if (bytes > MAX_CATALOG_OUTPUT_BYTES) child.kill()
    else chunks.push(chunk)
  })
  let diagnostic = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    if (diagnostic.length < MAX_DEFINITION_BYTES) diagnostic += chunk
  })
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  if (exitCode !== 0 || bytes > MAX_CATALOG_OUTPUT_BYTES) {
    throw new Error(
      `Descriptor-bound Agent definition catalog read failed (${String(exitCode)}): ${diagnostic.trim()}`,
    )
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!Array.isArray(value)) {
    throw new Error('Agent definition catalog reader returned invalid data.')
  }
  return value.map((entry: unknown) => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('name' in entry) ||
      typeof entry.name !== 'string' ||
      !('markdown' in entry) ||
      typeof entry.markdown !== 'string'
    ) {
      throw new Error('Agent definition catalog reader returned an invalid entry.')
    }
    return { name: entry.name, markdown: entry.markdown } satisfies BoundAgentDefinitionSource
  })
}

export async function readBoundAgentDefinitionSources(input: {
  readonly root: string
  readonly directory: string
  readonly beforeRead?: () => Promise<void>
  readonly platform?: NodeJS.Platform
}) {
  const platform = input.platform ?? process.platform
  const bound = await confinedDirectory({ ...input, platform })
  if (!bound) return []
  await input.beforeRead?.()
  return readChildOutput(
    spawnChildScript(
      CATALOG_READER_ENTRY,
      { expectedIdentity: bound.identity } satisfies AgentDefinitionCatalogReaderJob,
      {
        cwd: bound.path,
        env: agentDefinitionCatalogChildEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ),
  )
}
