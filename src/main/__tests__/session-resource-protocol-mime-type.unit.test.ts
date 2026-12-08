import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { handleMock } = vi.hoisted(() => ({ handleMock: vi.fn() }))

vi.mock('electron', () => ({ protocol: { handle: handleMock } }))

const loadSubject = () => import('../session-resource-protocol')

const OCTET_STREAM = 'application/octet-stream'

/** The status and content type the protocol answers for content of `mimeType`. */
async function served(mimeType: string) {
  vi.resetModules()
  handleMock.mockReset()
  const subject = await loadSubject()
  subject.registerSessionResourceProtocolOnce({
    readContent: async () => ({
      fileName: 'image.png',
      mimeType,
      body: new Blob([new Uint8Array([1])]).stream(),
    }),
  })
  const reference = subject.registerSessionResourceContentReference(
    {
      sessionId: SessionId('session-one'),
      resourceId: 'resource-one',
      fileName: 'image.png',
      mimeType: 'image/png',
    },
    41,
  )
  const handler: unknown = handleMock.mock.calls[0]?.[1]
  if (typeof handler !== 'function') throw new Error('Expected the Session resource handler.')
  const response: Response = await handler({
    method: 'GET',
    referrer: 'openwaggle://app/',
    url: reference.url,
  })
  return { status: response.status, contentType: response.headers.get('content-type') }
}

describe('the content type the Session resource protocol serves', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['image/png', 'image/png'],
    ['IMAGE/PNG', 'image/png'],
    ['image/svg+xml', 'image/svg+xml'],
    ['application/vnd.a-b_c!#$&^', 'application/vnd.a-b_c!#$&^'],
    ['text/plain; charset=utf-8', 'text/plain; charset=utf-8'],
    ['text/plain ;charset="utf-8"', 'text/plain ;charset="utf-8"'],
    ['text/html;profile=mcp-app;a=b', 'text/html;profile=mcp-app;a=b'],
    [`${'a'.repeat(127)}/${'b'.repeat(127)}`, `${'a'.repeat(127)}/${'b'.repeat(127)}`],
  ])('serves %j as %j', async (mimeType, expected) => {
    await expect(served(mimeType)).resolves.toEqual({ status: 200, contentType: expected })
  })

  it.each([
    '',
    'image',
    'image/',
    '/png',
    '-image/png',
    'image/png;',
    'image/png; charset',
    'image/png;=x',
    'image/png; a="b',
    'image/png ',
    'image/png\n',
    'invalid content type',
    'imagé/png',
    `${'a'.repeat(127)}/${'b'.repeat(128)}`,
  ])('serves %j as application/octet-stream', async (mimeType) => {
    await expect(served(mimeType)).resolves.toEqual({ status: 200, contentType: OCTET_STREAM })
  })

  // A type with 2 million parameters overflowed V8's regular expression stack, and the request
  // answered 404. Run under Node: `bun run test:node-runtime:unit:raw`.
  it('serves a type with millions of parameters as application/octet-stream', async () => {
    await expect(served(`a/b${';x=y'.repeat(2_000_000)}`)).resolves.toEqual({
      status: 200,
      contentType: OCTET_STREAM,
    })
  })
})
