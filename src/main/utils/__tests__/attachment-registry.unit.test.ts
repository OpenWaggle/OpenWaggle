import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { PreparedAttachment } from '@shared/types/agent'
import { afterEach, describe, expect, it } from 'vitest'
import { hydrateAttachmentSources } from '../attachment-hydration'
import type { PreparedAttachmentSnapshot } from '../attachment-preparation'
import {
  configurePreparedAttachmentRegistry,
  rememberPreparedAttachment,
  resetPreparedAttachmentRegistryForTests,
  resolvePreparedAttachmentCapability,
} from '../attachment-registry'
import { temporaryVolumeIgnoresCase } from './case-insensitive-volume-test-support'

const temporaryDirectories: string[] = []

async function makeFixture() {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-attachments-'))
  temporaryDirectories.push(userDataPath)
  const filePath = path.join(userDataPath, 'notes.txt')
  await fs.writeFile(filePath, 'Durable attachment contents')
  const attachment: PreparedAttachment = {
    id: 'attachment-durable-1',
    kind: 'text',
    origin: 'user-file',
    name: 'notes.txt',
    path: filePath,
    mimeType: 'text/plain',
    sizeBytes: Buffer.byteLength('Durable attachment contents'),
    contentSha256: createHash('sha256').update('Durable attachment contents').digest('hex'),
    extractedText: 'Durable attachment contents',
  }
  return { userDataPath, filePath, attachment }
}

afterEach(async () => {
  resetPreparedAttachmentRegistryForTests()
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true })),
  )
})

describe('prepared attachment registry', () => {
  it('retains browser provenance on restart and rejects changed optional source metadata', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    const browserAttachment = {
      ...attachment,
      origin: 'browser-preview',
      browserPreview: {
        pageUrl: 'http://localhost:3000',
        pageTitle: 'Preview',
        selector: '#save',
        tagName: 'button',
        role: 'button',
        elementText: 'Save',
        comment: 'Check this',
        sourceFile: 'src/button.tsx',
        sourceLine: 12,
        elementCount: 1,
      },
    } satisfies PreparedAttachment
    configurePreparedAttachmentRegistry(userDataPath)
    await rememberPreparedAttachment(browserAttachment, filePath)
    resetPreparedAttachmentRegistryForTests()
    configurePreparedAttachmentRegistry(userDataPath)
    await expect(resolvePreparedAttachmentCapability(browserAttachment)).resolves.toMatchObject({
      browserPreview: browserAttachment.browserPreview,
    })
    await expect(
      resolvePreparedAttachmentCapability({
        ...browserAttachment,
        browserPreview: { ...browserAttachment.browserPreview, sourceLine: 99 },
      }),
    ).rejects.toThrow('metadata does not match')
  })

  it('rehydrates a compact capability after a full main-process restart', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    configurePreparedAttachmentRegistry(userDataPath)
    await rememberPreparedAttachment(attachment, filePath)

    resetPreparedAttachmentRegistryForTests()
    configurePreparedAttachmentRegistry(userDataPath)
    await expect(resolvePreparedAttachmentCapability(attachment)).resolves.toMatchObject({
      contentSha256: attachment.contentSha256,
    })
    await expect(
      resolvePreparedAttachmentCapability({ ...attachment, contentSha256: '0'.repeat(64) }),
    ).rejects.toThrow('metadata does not match')
    const [hydrated] = await hydrateAttachmentSources([{ ...attachment, extractedText: '' }])

    expect(hydrated).toMatchObject({
      id: attachment.id,
      extractedText: 'Durable attachment contents',
      source: null,
    })
  })

  it('keeps extracted contents out of the durable capability file', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    configurePreparedAttachmentRegistry(userDataPath)
    await rememberPreparedAttachment(attachment, filePath)

    const files = await fs.readdir(userDataPath)
    const registryFile = files.find((entry) => entry.includes('attachment-capabilities'))
    expect(registryFile).toBeDefined()
    const persisted = await fs.readFile(path.join(userDataPath, registryFile ?? ''), 'utf8')
    expect(persisted).not.toContain('Durable attachment contents')
  })

  it('strips Host-only snapshot bytes before persisting a capability', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    configurePreparedAttachmentRegistry(userDataPath)
    const privateAttachment: PreparedAttachmentSnapshot = {
      ...attachment,
      immutableSourceBase64: 'aG9zdC1vbmx5LWJ5dGVz',
    }
    await rememberPreparedAttachment(privateAttachment, filePath)

    const files = await fs.readdir(userDataPath)
    const registryFile = files.find((entry) => entry.includes('attachment-capabilities'))
    const persisted = await fs.readFile(path.join(userDataPath, registryFile ?? ''), 'utf8')
    expect(persisted).not.toContain('immutableSourceBase64')
    expect(persisted).not.toContain('aG9zdC1vbmx5LWJ5dGVz')
  })

  // The Session Host is the registry's only writer (ADR 0079): one failed write must not fail
  // every attachment prepared after it.
  it('still writes after one write failed', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    const registryPath = path.join(userDataPath, 'prepared-attachment-capabilities.json')
    configurePreparedAttachmentRegistry(userDataPath)
    await rememberPreparedAttachment(attachment, filePath)
    // A directory with an entry where the file goes makes the rename fail.
    await fs.rm(registryPath)
    await fs.mkdir(path.join(registryPath, 'blocked'), { recursive: true })

    await expect(
      rememberPreparedAttachment({ ...attachment, id: 'attachment-refused' }, filePath),
    ).rejects.toThrow()
    await fs.rm(registryPath, { recursive: true })
    const later = { ...attachment, id: 'attachment-durable-2' }

    await expect(rememberPreparedAttachment(later, filePath)).resolves.toBeUndefined()
    expect(await fs.readFile(registryPath, 'utf8')).toContain('attachment-durable-2')
  })

  // One failed read of the registry file must not fail every later prepare until a restart.
  it('reads the registry again after one read failed', async () => {
    const { userDataPath, filePath, attachment } = await makeFixture()
    const registryPath = path.join(userDataPath, 'prepared-attachment-capabilities.json')
    configurePreparedAttachmentRegistry(userDataPath)
    await rememberPreparedAttachment(attachment, filePath)
    resetPreparedAttachmentRegistryForTests()
    configurePreparedAttachmentRegistry(userDataPath)
    // A directory where the file goes makes the read fail with EISDIR.
    await fs.rename(registryPath, `${registryPath}.saved`)
    await fs.mkdir(registryPath)

    await expect(resolvePreparedAttachmentCapability(attachment)).rejects.toThrow()
    await fs.rmdir(registryPath)
    await fs.rename(`${registryPath}.saved`, registryPath)

    await expect(resolvePreparedAttachmentCapability(attachment)).resolves.toMatchObject({
      id: attachment.id,
    })
  })

  // Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
  // one folder named `Shared` and `shared`.
  it.skipIf(!temporaryVolumeIgnoresCase())(
    'keeps a file named in another letter case by the name the volume stores',
    async () => {
      const { userDataPath, attachment } = await makeFixture()
      const stored = path.join(await fs.realpath(userDataPath), 'Shared', 'notes.txt')
      await fs.mkdir(path.dirname(stored))
      await fs.writeFile(stored, 'Durable attachment contents')
      configurePreparedAttachmentRegistry(userDataPath)
      await rememberPreparedAttachment(
        { ...attachment, path: stored },
        path.join(userDataPath, 'shared', 'notes.txt'),
      )

      await expect(
        resolvePreparedAttachmentCapability({ ...attachment, path: stored }),
      ).resolves.toMatchObject({ path: stored })
    },
  )
})
