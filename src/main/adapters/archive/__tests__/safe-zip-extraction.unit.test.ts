import fs from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { extractMcpbArchive } from '../../mcp/registry/registry-mcpb-archive'
import { extractZipArchiveSafely } from '../safe-zip-extraction'

const SYMBOLIC_LINK_MODE = 0o120777

async function archiveWith(add: (zip: JSZip) => void) {
  const zip = new JSZip()
  add(zip)
  return zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' })
}

describe('safe zip extraction', () => {
  it('unpacks folders and files into the destination', async () => {
    const destination = await temporaryTestDirectory('ow-zip-')
    const archive = await archiveWith((zip) => {
      zip.file('package/manifest.json', '{}\n')
      zip.file('package/bin/run.sh', '#!/bin/sh\n', { unixPermissions: 0o755 })
    })

    await extractZipArchiveSafely({ archive, destination, label: 'Extension archive' })

    expect(await fs.readFile(path.join(destination, 'package/manifest.json'), 'utf8')).toBe('{}\n')
    const mode = (await fs.stat(path.join(destination, 'package/bin/run.sh'))).mode & 0o777
    // Windows keeps no POSIX modes.
    if (process.platform !== 'win32') expect(mode).toBe(0o700)
  })

  it('names the archive by its label, and MCP bundles keep their own words', async () => {
    const destination = await temporaryTestDirectory('ow-zip-')
    const archive = await archiveWith((zip) => {
      zip.file('link', '/etc/passwd', { unixPermissions: SYMBOLIC_LINK_MODE })
    })

    await expect(
      extractZipArchiveSafely({ archive, destination, label: 'Extension archive' }),
    ).rejects.toThrow('Extension archive contains a symbolic link: link.')
    await expect(extractMcpbArchive(archive, destination)).rejects.toThrow(
      'MCPB archive contains a symbolic link: link.',
    )
    expect(await fs.readdir(destination)).toEqual([])
  })

  it('wraps a ZIP library refusal in the label', async () => {
    const destination = await temporaryTestDirectory('ow-zip-')

    await expect(
      extractMcpbArchive(Buffer.from('not a zip archive at all'), destination),
    ).rejects.toThrow(/^End of central directory record signature not found/)
    await expect(
      extractZipArchiveSafely({
        archive: await archiveWith((zip) => zip.file('../escape', 'x')),
        destination,
        label: 'Extension archive',
      }),
    ).rejects.toThrow(/^Extension archive contains an unsafe path or invalid ZIP metadata/)
  })
})
