import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../utils/child-script-spawn'
import {
  AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
  type AgentDefinitionCatalogReaderJob,
  MAX_DEFINITION_BYTES,
} from './agent-definition-catalog-reader-job'

const filesystemConstants = process.getBuiltinModule('node:fs').constants
const OPEN_DIRECTORY_NO_FOLLOW =
  filesystemConstants.O_RDONLY |
  (filesystemConstants.O_DIRECTORY ?? 0) |
  (filesystemConstants.O_NOFOLLOW ?? 0)
const MAX_CATALOG_OUTPUT_BYTES = 96 * 1024 * 1024
/** The reader entry the main build emits beside the main bundle (agent-definition-catalog-reader-entry.ts). */
const CATALOG_READER_ENTRY = path.join(__dirname, AGENT_DEFINITION_CATALOG_READER_FILE_NAME)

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

async function bindWindowsCatalogDirectory(current: string, canonicalRoot: string) {
  const [bound, visible, canonicalDirectory] = await Promise.all([
    fs.lstat(current),
    fs.stat(current),
    fs.realpath(current),
  ])
  const confined = path.relative(canonicalRoot, canonicalDirectory)
  if (
    bound.isSymbolicLink() ||
    !bound.isDirectory() ||
    bound.dev !== visible.dev ||
    bound.ino !== visible.ino ||
    confined.startsWith('..') ||
    path.isAbsolute(confined)
  ) {
    throw new Error('Agent definition catalog directory changed outside its selected scope.')
  }
  return { path: current, identity: `${bound.dev}:${bound.ino}` }
}

async function bindDescriptorCatalogDirectory(current: string, canonicalRoot: string) {
  const handle = await fs.open(current, OPEN_DIRECTORY_NO_FOLLOW)
  try {
    const [bound, visible, canonicalDirectory] = await Promise.all([
      handle.stat(),
      fs.stat(current),
      fs.realpath(current),
    ])
    const confined = path.relative(canonicalRoot, canonicalDirectory)
    if (
      bound.dev !== visible.dev ||
      bound.ino !== visible.ino ||
      confined.startsWith('..') ||
      path.isAbsolute(confined)
    ) {
      throw new Error('Agent definition catalog directory changed outside its selected scope.')
    }
    return { path: current, identity: `${bound.dev}:${bound.ino}` }
  } finally {
    await handle.close()
  }
}

async function confinedDirectory(input: {
  readonly root: string
  readonly directory: string
  readonly platform: NodeJS.Platform
}) {
  let canonicalRoot: string
  try {
    canonicalRoot = await fs.realpath(input.root)
  } catch (error) {
    if (filesystemCode(error) === 'ENOENT') return undefined
    throw error
  }
  const relative = path.relative(path.resolve(input.root), path.resolve(input.directory))
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Agent definition catalog directory is outside its selected scope.')
  }
  let current = canonicalRoot
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    let stats: Awaited<ReturnType<typeof fs.lstat>>
    try {
      stats = await fs.lstat(current)
    } catch (error) {
      if (filesystemCode(error) === 'ENOENT') return undefined
      throw error
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error('Agent definition catalog directories must not be symbolic links.')
    }
  }
  return input.platform === 'win32'
    ? bindWindowsCatalogDirectory(current, canonicalRoot)
    : bindDescriptorCatalogDirectory(current, canonicalRoot)
}

async function readChildOutput(child: ChildProcess) {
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
