import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createLegacySseClientTransport } from '../runtime/legacy-sse-client-transport'

class LegacySseTransport {
  readonly url: URL
  readonly options: object

  constructor(url: URL, options: object) {
    this.url = url
    this.options = options
  }
}

const client = vi.hoisted(() => ({ load: vi.fn() }))

vi.mock('../sdk/mcp-client-sdk', () => ({ loadMcpClientSdk: client.load }))

beforeEach(() => {
  client.load.mockReset()
})

describe('the legacy SSE transport', () => {
  // The client SDK is a file of its own in a built app: only a connection to an SSE server loads it.
  it("is the client SDK's SSE transport, which loads when the first one is made", async () => {
    client.load.mockResolvedValue({ SSEClientTransport: LegacySseTransport })
    const url = new URL('https://mcp.example/sse')
    const options = { requestInit: { headers: { accept: 'text/event-stream' } } }

    expect(client.load).not.toHaveBeenCalled()
    const transport = await createLegacySseClientTransport(url, options)

    expect(transport).toBeInstanceOf(LegacySseTransport)
    expect(transport).toMatchObject({ url, options })
    expect(client.load).toHaveBeenCalledTimes(1)
  })

  it('refuses a client SDK without it', async () => {
    client.load.mockResolvedValue({})

    await expect(
      createLegacySseClientTransport(new URL('https://mcp.example/sse'), {}),
    ).rejects.toThrow(
      'The installed MCP SDK does not provide its legacy SSE compatibility transport.',
    )
  })
})
