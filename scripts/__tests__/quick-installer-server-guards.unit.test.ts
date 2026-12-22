import { describe, expect, it } from 'vitest'
import { runInstallerBlock } from '../test-support/installer-blocks'

/** Replaces curl so a block prints the arguments of each request instead of sending it. */
const PRINT_CURL = 'curl() { printf "curl %s\\n" "$*"; }'

describe('quick installer --server guards (ADR 0095)', () => {
  it('pins release metadata requests to HTTPS in a --server install', async () => {
    const server = await runInstallerBlock(
      ['RELEASE RESOLUTION'],
      `${PRINT_CURL}
       SERVER_INSTALL=1
       fetch_release_pages "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases"
       curl_release_metadata "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases/tags/v1.0.0"
       curl_release_metadata "http://127.0.0.1:9999/release"`,
    )
    const requests = server.stdout.trim().split('\n')
    expect(requests).toHaveLength(3)
    expect(requests[0]).toContain(
      '--proto =https --proto-redir =https -fsSL https://api.github.com/',
    )
    expect(requests[0]).toContain('releases?per_page=100&page=1')
    expect(requests[1]).toContain(
      '--proto =https --proto-redir =https -fsSL https://api.github.com/',
    )
    // A loopback test API override stays plain HTTP
    expect(requests[2]).not.toContain('--proto')

    const desktop = await runInstallerBlock(
      ['RELEASE RESOLUTION'],
      `${PRINT_CURL}
       SERVER_INSTALL=""
       curl_release_metadata "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases/tags/v1.0.0"`,
    )
    expect(desktop.stdout).not.toContain('--proto')
  })
})
