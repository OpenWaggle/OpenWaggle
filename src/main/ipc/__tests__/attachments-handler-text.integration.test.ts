import { ATTACHMENT } from '@shared/constants/resource-limits'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import { agentSendPayloadSchema, preparedAttachmentSchema } from '@shared/schemas/validation'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  files,
  hostOperation,
  prepareAttachmentsMock,
  readdirMock,
  registerDirectory,
  resetAttachmentHandlerMocks,
  rmMock,
  unlinkMock,
  writeFileMock,
} from './attachments-handler.test-harness'

const PRIVATE_PROMPT_FILE_MODE = 0o600

describe('attachments:prepare-from-text in the Session Host', () => {
  beforeEach(async () => {
    await resetAttachmentHandlerMocks()
  })

  it('stores full long text and returns a bounded preview accepted by submission', async () => {
    const handler = await hostOperation('attachments:prepare-from-text')

    const longText = 'x'.repeat(50_000)
    const result = decodeUnknownExactOrThrow(
      preparedAttachmentSchema,
      await handler(longText, 'operation-1'),
    )

    expect(result).toMatchObject({
      kind: 'text',
      origin: 'auto-paste-text',
      mimeType: 'text/markdown',
    })
    expect(result.extractedText.length).toBe(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)
    expect(result.extractedText).toMatch(/\n\.\.\.\[truncated\]$/)
    expect(files.get(result.path)?.content.toString('utf8')).toBe(longText)
    expect(() =>
      decodeUnknownExactOrThrow(agentSendPayloadSchema, {
        text: '',
        attachments: [result],
      }),
    ).not.toThrow()
    expect(result).toEqual(
      expect.objectContaining({
        name: expect.stringMatching(/^prompt-\d+\.md$/),
      }),
    )
    // The Host writes the prompt in one piece, readable only by the app.
    expect(writeFileMock).toHaveBeenCalledWith(result.path, longText, {
      encoding: 'utf8',
      mode: PRIVATE_PROMPT_FILE_MODE,
    })
  })

  it('names the attachment after the label the composer shows, through its file name', async () => {
    const handler = await hostOperation('attachments:prepare-from-text')
    const longText = 'x'.repeat(50_000)

    const result = decodeUnknownExactOrThrow(
      preparedAttachmentSchema,
      await handler(longText, 'operation-named', 'Pasted Text 1.md'),
    )

    expect(result.name).toBe('Pasted Text 1.md')
    expect(result.path).toMatch(
      /^\/tmp\/user-data\/temp-attachments\/prompt-\d+-[0-9a-f]{8}\/Pasted Text 1\.md$/,
    )
    expect(files.get(result.path)?.content.toString('utf8')).toBe(longText)
  })

  it.each([
    '',
    '../escape.md',
    'nested/name.md',
    '.hidden.md',
    'Pasted Text 1.txt',
    'line\nbreak.md',
    '[Attachment: x].md',
    `${'终'.repeat(100)}.md`,
  ])('rejects the attachment name %j', async (name) => {
    const handler = await hostOperation('attachments:prepare-from-text')

    await expect(handler('text', 'operation-unnamed', name)).rejects.toThrow(
      'Attachment name must be a Markdown file name',
    )
    expect(prepareAttachmentsMock).not.toHaveBeenCalled()
  })

  it('rejects empty text input', async () => {
    const handler = await hostOperation('attachments:prepare-from-text')

    await expect(handler('', 'operation-2')).rejects.toThrow(
      'Attachment text must be a non-empty string.',
    )
  })

  it('names the operation id argument it refuses', async () => {
    const handler = await hostOperation('attachments:prepare-from-text')

    await expect(handler('text', '')).rejects.toThrow('Operation ID must be a non-empty string.')
  })

  it('rejects text input larger than the per-attachment limit', async () => {
    const handler = await hostOperation('attachments:prepare-from-text')
    const oversizedText = 'x'.repeat(ATTACHMENT.MAX_SIZE_BYTES + 1)

    await expect(handler(oversizedText, 'operation-oversized')).rejects.toThrow(
      'Generated attachment exceeds 8 MB.',
    )
  })

  it('removes stale named prompt directories and keeps fresh or unrelated ones', async () => {
    const root = '/tmp/user-data/temp-attachments'
    const day = 24 * 60 * 60 * 1000
    registerDirectory(`${root}/prompt-1-0123abcd`, Date.now() - 2 * day)
    registerDirectory(`${root}/prompt-2-89abcdef`)
    registerDirectory(`${root}/notes`, Date.now() - 2 * day)
    readdirMock.mockResolvedValueOnce(['prompt-1-0123abcd', 'prompt-2-89abcdef', 'notes'])

    const { cleanupTempAttachments } = await import('../../utils/attachment-temp-files')
    await cleanupTempAttachments()

    expect(rmMock).toHaveBeenCalledWith(`${root}/prompt-1-0123abcd`, {
      recursive: true,
      force: true,
    })
    expect(rmMock).toHaveBeenCalledTimes(1)
    expect(unlinkMock).not.toHaveBeenCalled()
  })
})
