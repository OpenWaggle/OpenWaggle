import * as Effect from 'effect/Effect'
import { Schema } from '@shared/schema'
import { Option } from 'effect'
import { extractMcpbArchive } from './registry-mcpb-archive'
import { loadMcpbLauncher, type McpbCachedLauncher } from './registry-mcpb-manifest'
import {
  fetchBoundedRegistryResource,
  type RegistryResourceFetcher,
} from './registry-secure-download'
import { platformPath } from '../../../platform/platform-services'
import { readFileText } from '../../platform-file-access'
import { sha256 } from '../../platform/hashing'
import { withFileSystem } from '../../../platform/platform-file-errors'

const MCPB_DOWNLOAD_LIMIT_BYTES = 100 * 1_024 * 1_024
const MCPB_DOWNLOAD_TIMEOUT_MS = 60_000
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const INTEGRITY_FILE = '.openwaggle-mcpb-integrity.json'
const CACHE_DIRECTORY_MODE = 0o700
const CACHE_FILE_MODE = 0o600
const ARTIFACT_REDIRECT_DOMAINS = [
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
] as const

/** A verified bundle's launcher; it runs from the bundle's own directory. */
export interface InstalledMcpbLauncher extends McpbCachedLauncher {
  readonly cwd: string
}

const nodeErrorSchema = Schema.Struct({ code: Schema.String })
const integrityMarkerSchema = Schema.Struct({
  sha256: Schema.optionalKey(Schema.Unknown),
  schemaVersion: Schema.optionalKey(Schema.Unknown),
})

function nodeErrorCode(value: unknown) {
  return Schema.is(nodeErrorSchema)(value) ? value.code : undefined
}

function validateArtifactUrl(identifier: string) {
  const url = new URL(identifier)
  const githubRelease =
    url.hostname === 'github.com' && url.pathname.includes('/releases/download/')
  const gitlabRelease =
    url.hostname === 'gitlab.com' &&
    url.pathname.includes('/-/releases/') &&
    url.pathname.includes('/downloads/')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (!githubRelease && !gitlabRelease) ||
    !url.pathname.toLowerCase().includes('mcp')
  ) {
    throw new Error('MCPB packages require an HTTPS GitHub or GitLab MCP release URL.')
  }
  return url
}

async function validateCachedPackage(input: {
  readonly root: string
  readonly expectedSha256: string
  readonly homeDir: string
  readonly platform: NodeJS.Platform
}) {
  const rootMetadata = await withFileSystem((fs) => fs.lstat(input.root))
  if (rootMetadata.type !== 'Directory') {
    throw new Error('Verified MCPB cache entry is not a regular directory.')
  }
  const marker: unknown = JSON.parse(
    await readFileText(platformPath().join(input.root, INTEGRITY_FILE)),
  )
  const integrity = Schema.decodeUnknownOption(integrityMarkerSchema)(marker)
  if (
    Option.isNone(integrity) ||
    integrity.value.sha256 !== input.expectedSha256 ||
    integrity.value.schemaVersion !== 1
  ) {
    throw new Error('Verified MCPB cache entry failed its integrity marker check.')
  }
  return loadMcpbLauncher({
    root: input.root,
    homeDir: input.homeDir,
    platform: input.platform,
  })
}

async function cachedLauncher(input: {
  readonly root: string
  readonly expectedSha256: string
  readonly homeDir: string
  readonly platform: NodeJS.Platform
}) {
  const launcher = await validateCachedPackage(input)
  const result: InstalledMcpbLauncher = { ...launcher, cwd: input.root }
  return result
}

/**
 * Downloads an MCPB bundle, checks its SHA-256 against the Registry, and unpacks it into
 * `<cacheRoot>/mcpb/<sha256>`. A bundle that fails any check leaves nothing behind.
 */
export async function installVerifiedMcpb(input: {
  readonly identifier: string
  readonly expectedSha256: string
  readonly cacheRoot: string
  readonly homeDir: string
  readonly platform?: NodeJS.Platform
  readonly fetchResource?: RegistryResourceFetcher
}) {
  const path = platformPath()
  if (!SHA256_PATTERN.test(input.expectedSha256)) {
    throw new Error('MCPB registry entry requires a lowercase SHA-256 file hash.')
  }
  const url = validateArtifactUrl(input.identifier)
  const archive = await fetchBoundedRegistryResource({
    url,
    limitBytes: MCPB_DOWNLOAD_LIMIT_BYTES,
    timeoutMs: MCPB_DOWNLOAD_TIMEOUT_MS,
    accept: 'application/octet-stream',
    allowedDomains: ARTIFACT_REDIRECT_DOMAINS,
    ...(input.fetchResource ? { fetchResource: input.fetchResource } : {}),
  })
  const actualSha256 = sha256(archive, 'hex')
  if (actualSha256 !== input.expectedSha256) {
    throw new Error(
      'MCPB artifact SHA-256 did not match the Registry metadata; nothing was installed.',
    )
  }

  const platform = input.platform ?? process.platform
  const cacheBase = path.join(input.cacheRoot, 'mcpb')
  const finalRoot = path.join(cacheBase, actualSha256)
  await withFileSystem((fs) =>
    Effect.andThen(
      fs.makeDirectory(cacheBase, { recursive: true, mode: CACHE_DIRECTORY_MODE }),
      fs.chmod(cacheBase, CACHE_DIRECTORY_MODE),
    ),
  )
  try {
    return await cachedLauncher({
      root: finalRoot,
      expectedSha256: actualSha256,
      homeDir: input.homeDir,
      platform,
    })
  } catch (error) {
    if (nodeErrorCode(error) !== 'ENOENT') throw error
  }

  const stagingRoot = await withFileSystem((fs) =>
    fs.makeTempDirectory({ directory: cacheBase, prefix: `.install-${actualSha256}-` }),
  )
  try {
    await extractMcpbArchive(archive, stagingRoot)
    await loadMcpbLauncher({ root: stagingRoot, homeDir: input.homeDir, platform })
    await withFileSystem((fs) =>
      fs.writeFileString(
        path.join(stagingRoot, INTEGRITY_FILE),
        `${JSON.stringify({ schemaVersion: 1, sha256: actualSha256 })}\n`,
        { flag: 'wx', mode: CACHE_FILE_MODE },
      ),
    )
    try {
      await withFileSystem((fs) => fs.rename(stagingRoot, finalRoot))
    } catch (error) {
      if (nodeErrorCode(error) !== 'EEXIST' && nodeErrorCode(error) !== 'ENOTEMPTY') throw error
    }
    return await cachedLauncher({
      root: finalRoot,
      expectedSha256: actualSha256,
      homeDir: input.homeDir,
      platform,
    })
  } finally {
    await withFileSystem((fs) => fs.remove(stagingRoot, { force: true, recursive: true }))
  }
}
