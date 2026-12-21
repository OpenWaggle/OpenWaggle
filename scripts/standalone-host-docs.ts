/**
 * Fails the standalone Host build when its installed docs would not load. The bundle's index is
 * decoded with the schema the Host decodes it with (src/main/adapters/filesystem-docs-bundle-service.ts),
 * then must list topics whose files exist (scripts/standalone-tarball-docs.ts, the smoke's check).
 * Without this, an empty or stale `build/openwaggle-docs` would ship and the Host's docs tool
 * would have nothing to read.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { safeDecodeUnknown } from '@shared/schema'
import { installedDocsManifestSchema } from '@shared/schemas/docs'
import { assertInstalledDocsBundle } from './standalone-tarball-docs'

export async function assertBuildableDocsBundle(bundleDirectory: string) {
  const indexPath = path.join(bundleDirectory, 'index.json')
  const raw = await fs.readFile(indexPath, 'utf8').catch((error: unknown) => {
    throw new Error(`Missing ${indexPath}; run \`bun run docs:generate\` first.`, { cause: error })
  })
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${indexPath} is not JSON; run \`bun run docs:generate\` again.`, {
      cause: error,
    })
  }
  const decoded = safeDecodeUnknown(installedDocsManifestSchema, parsed)
  if (!decoded.success) {
    throw new Error(
      `${indexPath} does not match the installed docs schema the Host reads: ${decoded.issues.join('; ')}`,
    )
  }
  await assertInstalledDocsBundle(bundleDirectory)
}
