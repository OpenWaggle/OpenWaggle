import type { PreparedAttachment } from '@shared/types/agent'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  hostOperation,
  registerFile,
  resetAttachmentHandlerMocks,
  showMessageBoxMock,
} from './attachments-handler.test-harness'

describe('Session Host attachment limits and hydration', () => {
  beforeEach(async () => {
    await resetAttachmentHandlerMocks()
  })

  it.each([
    ['an empty project path', '', [], 'Project path must be a non-empty string.'],
    ['paths that are not a list', '/tmp/repo', 'a.txt', 'Attachment paths must be a list of'],
  ])('names the argument it refuses: %s', async (_case, projectPath, paths, message) => {
    const handler = await hostOperation('attachments:prepare')

    await expect(handler(projectPath, paths)).rejects.toThrow(message)
  })

  it('prepares other file types as copy-only file attachments in project Sessions', async () => {
    registerFile('/tmp/repo/archive.zip', Buffer.from('zip-data'))

    const handler = await hostOperation('attachments:prepare')

    const result = await handler('/tmp/repo', ['/tmp/repo/archive.zip'])

    expect(result).toEqual([
      expect.objectContaining({
        kind: 'file',
        origin: 'user-file',
        name: 'archive.zip',
        path: '/tmp/repo/archive.zip',
        mimeType: 'application/octet-stream',
        sizeBytes: 8,
      }),
    ])
  })

  it('rejects copy-only file attachments larger than 256 MB', async () => {
    registerFile('/tmp/repo/huge-recording.mp4', Buffer.from('mp4'), 257 * 1024 * 1024)

    const handler = await hostOperation('attachments:prepare')

    await expect(handler('/tmp/repo', ['/tmp/repo/huge-recording.mp4'])).rejects.toThrow(
      'Attachment exceeds 256 MB',
    )
  })

  it('rejects attachments larger than per-file limit', async () => {
    registerFile('/tmp/repo/huge.txt', Buffer.from('small-buffer'), 9 * 1024 * 1024)

    const handler = await hostOperation('attachments:prepare')

    await expect(handler('/tmp/repo', ['/tmp/repo/huge.txt'])).rejects.toThrow(
      'Attachment exceeds 8 MB',
    )
  })

  it('rejects payloads that exceed total size limit', async () => {
    registerFile('/tmp/repo/a.txt', Buffer.alloc(7 * 1024 * 1024))
    registerFile('/tmp/repo/b.txt', Buffer.alloc(7 * 1024 * 1024))
    registerFile('/tmp/repo/c.txt', Buffer.alloc(7 * 1024 * 1024))

    const handler = await hostOperation('attachments:prepare')

    await expect(
      handler('/tmp/repo', ['/tmp/repo/a.txt', '/tmp/repo/b.txt', '/tmp/repo/c.txt']),
    ).rejects.toThrow('Total document size exceeds 20 MB')
  })

  it('accepts user-selected screenshot files outside the selected project root', async () => {
    const screenshotPath = '/tmp/Desktop/Screenshot 2026-05-14 at 1.23.45 PM.png'
    registerFile(screenshotPath, Buffer.from('fake-screenshot-bytes'))

    const handler = await hostOperation('attachments:prepare')

    const result = await handler('/tmp/repo', [screenshotPath])

    expect(result).toEqual([
      expect.objectContaining({
        kind: 'image',
        origin: 'user-file',
        name: 'Screenshot 2026-05-14 at 1.23.45 PM.png',
        path: screenshotPath,
        mimeType: 'image/png',
        extractedText: 'OCR extracted text',
      }),
    ])
    expect(showMessageBoxMock).not.toHaveBeenCalled()
  })

  it('hydrates binary source for image/pdf attachments in main process', async () => {
    registerFile('/tmp/repo/diagram.png', Buffer.from('image-bytes'))
    registerFile('/tmp/repo/spec.pdf', Buffer.from('pdf-bytes'))
    registerFile('/tmp/repo/notes.txt', Buffer.from('notes'))

    const handler = await hostOperation('attachments:prepare')
    const prepared = fromAny<PreparedAttachment[], unknown>(
      await handler('/tmp/repo', [
        '/tmp/repo/diagram.png',
        '/tmp/repo/spec.pdf',
        '/tmp/repo/notes.txt',
      ]),
    )

    const { hydrateAttachmentSources } = await import('../../utils/attachment-hydration')
    const hydrated = await hydrateAttachmentSources(prepared)

    expect(hydrated[0]).toMatchObject({
      kind: 'image',
      source: { type: 'data', mimeType: 'image/png' },
    })
    expect(hydrated[1]).toMatchObject({
      kind: 'pdf',
      source: { type: 'data', mimeType: 'application/pdf' },
    })
    expect(hydrated[2]).toMatchObject({
      kind: 'text',
      source: null,
    })
  })
})
