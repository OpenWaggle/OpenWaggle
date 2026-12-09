import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import { HOST_UI_REVISION_35_WORKSPACE_FILES_CHANNELS } from '@shared/types/host-ui-machine-channels/workspace-files'
import { describe, expect, it } from 'vitest'
import { isSameWorkingTree } from '@shared/utils/worktree'
import { workspaceFileRevision } from '../../utils/workspace-file-revision'
import {
  afterHostAnswered,
  canonicalProject,
  harness,
  invoke,
  PROJECT_PATH,
  relay,
} from './workspace-files-handler.test-harness'

/**
 * The folder as the renderer named it, which its diff memory matches with `isSameWorkingTree`,
 * and, when it differs, its real path.
 */
function treeChangeOf(projectPath: string) {
  expect(isSameWorkingTree(projectPath, PROJECT_PATH)).toBe(true)
  return projectPath === canonicalProject ? [projectPath] : [projectPath, canonicalProject]
}

function edits(batches: number, changesPerBatch: number, text = '') {
  return {
    projectPath: PROJECT_PATH,
    path: 'src/example.ts',
    expectedRevision: 'revision-1',
    baseVersion: 0,
    batches: Array.from({ length: batches }, (_, version) => ({
      version,
      changes: Array.from({ length: changesPerBatch }, () => ({
        rangeOffset: 0,
        rangeLength: 0,
        text,
      })),
    })),
  }
}

const SAVE = { projectPath: PROJECT_PATH, path: 'a.ts', content: 'x', expectedRevision: 'r1' }

describe('workspace files the window relays to the Session Host', () => {
  it('relays every workspace file channel the Host answers, and answers none itself', () => {
    for (const channel of HOST_UI_REVISION_35_WORKSPACE_FILES_CHANNELS) {
      if (channel === 'composer:file-suggest') continue
      expect(harness.relays.has(channel) || harness.handlers.has(channel)).toBe(true)
      expect(harness.windowOnly.has(channel)).toBe(false)
    }
  })

  // The Session protocol's JSON cannot hold bytes, so the Host sends a preview's as base64.
  it.each([
    ['workspace-files:read', [PROJECT_PATH, 'logo.png']],
    ['workspace-files:read-with-encoding', [PROJECT_PATH, 'logo.png', 'utf-8']],
  ])('%s gives the renderer an image preview as bytes again', async (channel, args) => {
    harness.host = () => ({
      handled: true,
      result: { previewKind: 'image', path: 'logo.png', dataBase64: 'iVBORw==' },
    })

    const read = await invoke(channel, ...args)

    expect(harness.hostCalls).toEqual([[channel, args]])
    expect(read).toEqual({
      value: {
        previewKind: 'image',
        path: 'logo.png',
        data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
    })
  })

  it('refuses a read when the window is not attached to a Session Host', async () => {
    harness.host = () => ({ handled: false })

    await expect(invoke('workspace-files:read', PROJECT_PATH, 'a.ts')).rejects.toBeInstanceOf(Error)
  })

  it.each(['workspace-files:search-content', 'workspace-files:cancel-content-search'])(
    '%s names the window as the owner of its content search',
    (channel) => {
      const args = relay(channel).prepareRemoteArgs?.({ sender: { id: 9 } }, PROJECT_PATH, 'q', 5)

      expect(args).toEqual([PROJECT_PATH, 'q', 5, 'window:9'])
    },
  )

  it.each<[string, unknown, string]>([
    [
      'workspace-files:write',
      {
        ...SAVE,
        content: 'x'.repeat(WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES + 1),
      },
      'Invalid arguments for "workspace-files:write"',
    ],
    [
      'workspace-files:apply-document-edits',
      edits(WORKSPACE_FILES.DOCUMENT_EDIT_BATCH_LIMIT + 1, 1),
      'Invalid arguments for "workspace-files:apply-document-edits"',
    ],
    [
      'workspace-files:apply-document-edits',
      edits(9, WORKSPACE_FILES.DOCUMENT_EDIT_CHANGES_PER_BATCH_LIMIT),
      'Document edit request contains too many changes.',
    ],
  ])('refuses an oversized %s before sending it to the Host', async (channel, input, message) => {
    await expect(invoke(channel, input)).rejects.toThrow(message)
    expect(harness.hostCalls).toEqual([])
  })

  it.each<[string, unknown]>([
    ['workspace-files:write', SAVE],
    ['workspace-files:apply-document-edits', edits(1, 1, 'x')],
  ])('sends a valid %s to the Host unchanged', async (channel, input) => {
    harness.host = () => ({ handled: true, result: { status: 'saved' } })

    await expect(invoke(channel, input)).resolves.toEqual({ value: { status: 'saved' } })
    expect(harness.hostCalls).toEqual([[channel, [input]]])
  })

  // The Host drops its own Git status in process; this broadcast is how the diff panel forgets
  // the diffs it remembered for the tree (`diff-memory-feed.ts`, `forgetDiffsOfTree`).
  it.each(['workspace-files:write', 'workspace-files:apply-document-edits'])(
    'tells every window the tree changed after %s saved, and only then',
    async (channel) => {
      const input = channel === 'workspace-files:write' ? SAVE : edits(1, 1, 'x')
      harness.host = () => ({ handled: true, result: { status: 'conflict' } })
      await invoke(channel, input)
      expect(harness.treeChanges).toEqual([])

      harness.host = () => ({ handled: true, result: { status: 'saved' } })
      await invoke(channel, input)
      expect(harness.treeChanges).toEqual(treeChangeOf(PROJECT_PATH))
    },
  )

  it('tells every window the tree changed after every entry change', async () => {
    for (const channel of [
      'workspace-files:create-entry',
      'workspace-files:move-entry',
      'workspace-files:duplicate-entry',
      'workspace-files:trash-entry',
    ]) {
      await afterHostAnswered(channel, { path: 'src/new.ts' }, { projectPath: PROJECT_PATH })
    }

    expect(harness.treeChanges).toEqual(
      Array.from({ length: 4 }, () => treeChangeOf(PROJECT_PATH)).flat(),
    )
  })
})

/** A connection that closed before the Host answered: the save may be on disk. */
function connectionClosed() {
  return Object.assign(new Error('Local Session Host connection closed.'), { code: 'ECONNRESET' })
}

/** A text read of `content`, with the revision the Host's reader gives it. */
function textRead(content: string, documentVersion: number, modifiedAt = 42) {
  const bytes = Buffer.from(content, 'utf8')
  return {
    handled: true,
    result: {
      previewKind: 'text',
      content,
      size: bytes.byteLength,
      modifiedAt,
      revision: workspaceFileRevision(modifiedAt, bytes.byteLength, bytes),
      documentVersion,
      fidelity: { encoding: 'utf-8', lineEnding: 'lf' },
    },
  }
}

/** A Host whose save answers are lost, and which answers reads with `read`. */
function losingSaveAnswers(read: () => { handled: boolean; result?: unknown }) {
  return (channel: string) => {
    if (channel === 'workspace-files:read') return read()
    throw connectionClosed()
  }
}

const DOCUMENT_EDITS = {
  projectPath: PROJECT_PATH,
  path: 'a.ts',
  expectedRevision: 'r1',
  baseVersion: 3,
  batches: [
    { version: 4, changes: [{ rangeOffset: 0, rangeLength: 0, text: 'y' }] },
    { version: 5, changes: [{ rangeOffset: 0, rangeLength: 0, text: 'z' }] },
  ],
}

describe('a save whose answer the connection lost', () => {
  it('answers a write the disk holds as saved, and tells the windows', async () => {
    harness.host = losingSaveAnswers(() => textRead(SAVE.content, 0))

    const saved = await invoke('workspace-files:write', SAVE)

    const read = textRead(SAVE.content, 0).result
    expect(saved).toEqual({
      value: {
        status: 'saved',
        size: read.size,
        modifiedAt: read.modifiedAt,
        revision: read.revision,
      },
    })
    expect(harness.hostCalls.map(([channel]) => channel)).toEqual([
      'workspace-files:write',
      'workspace-files:read',
    ])
    expect(harness.treeChanges).toEqual(treeChangeOf(PROJECT_PATH))
  })

  it('reports the lost answer when the disk holds something else', async () => {
    harness.host = losingSaveAnswers(() => textRead('older text', 0))

    await expect(invoke('workspace-files:write', SAVE)).rejects.toThrow(
      'Local Session Host connection closed.',
    )
    expect(harness.treeChanges).toEqual([])
  })

  it('answers document edits the Host applied as saved, at their last version', async () => {
    harness.host = losingSaveAnswers(() => textRead('zyx', 5, 77))

    const saved = await invoke('workspace-files:apply-document-edits', DOCUMENT_EDITS)

    const read = textRead('zyx', 5, 77).result
    expect(saved).toEqual({
      value: {
        status: 'saved',
        version: 5,
        size: read.size,
        modifiedAt: 77,
        revision: read.revision,
        encoding: 'utf-8',
        lineEnding: 'lf',
      },
    })
    expect(harness.treeChanges).toEqual(treeChangeOf(PROJECT_PATH))
  })

  // The base version means the Host never applied them; version 0 means the file changed
  // under another hand and the Host read it afresh.
  it.each([3, 0])('reports the lost answer when the document is at version %i', async (version) => {
    harness.host = losingSaveAnswers(() => textRead('x', version))

    await expect(invoke('workspace-files:apply-document-edits', DOCUMENT_EDITS)).rejects.toThrow(
      'Local Session Host connection closed.',
    )
    expect(harness.treeChanges).toEqual([])
  })

  it('does not read the file again after an answer the Host gave', async () => {
    harness.host = () => {
      throw new Error('Project path is not authorized for workspace access.')
    }

    await expect(invoke('workspace-files:write', SAVE)).rejects.toThrow('not authorized')
    expect(harness.hostCalls).toHaveLength(1)
  })
})
