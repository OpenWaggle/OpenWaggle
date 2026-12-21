import { extractZipArchiveSafely } from '../../archive/safe-zip-extraction'

/** Unpacks a downloaded MCP bundle (`.mcpb`, a ZIP archive) with the shared safety checks. */
export function extractMcpbArchive(archive: Buffer, destination: string) {
  return extractZipArchiveSafely({ archive, destination, label: 'MCPB archive' })
}
