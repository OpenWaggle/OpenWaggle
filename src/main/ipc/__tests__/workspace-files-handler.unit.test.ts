import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import { HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS } from '@shared/types/host-ui-machine-channels/workspace-files'
import { describe, expect, it } from 'vitest'
import {
  afterHostAnswered,
  canonicalProject,
  harness,
  invoke,
  PROJECT_PATH,
  relay,
} from './workspace-files-handler.test-harness'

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
    for (const channel of HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS) {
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
    harness.hostRead = {
      handled: true,
      result: { previewKind: 'image', path: 'logo.png', dataBase64: 'iVBORw==' },
    }

    const read = await invoke(channel, ...args)

    expect(harness.hostReads).toEqual([[channel, args]])
    expect(read).toEqual({
      value: {
        previewKind: 'image',
        path: 'logo.png',
        data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
    })
  })

  it('refuses a read when the window is not attached to a Session Host', async () => {
    harness.hostRead = { handled: false }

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
  ])('refuses an oversized %s before sending it to the Host', (channel, input, message) => {
    expect(() => relay(channel).prepareRemoteArgs?.({ sender: { id: 1 } }, input)).toThrow(message)
  })

  it.each<[string, unknown]>([
    ['workspace-files:write', SAVE],
    ['workspace-files:apply-document-edits', edits(1, 1, 'x')],
  ])('sends a valid %s to the Host unchanged', (channel, input) => {
    expect(relay(channel).prepareRemoteArgs?.({ sender: { id: 1 } }, input)).toEqual([input])
  })

  // The window's Git status cache and its broadcast stay until the git channels move.
  it.each(['workspace-files:write', 'workspace-files:apply-document-edits'])(
    'invalidates the window Git status after %s saved, and only then',
    async (channel) => {
      await afterHostAnswered(channel, { status: 'conflict' }, SAVE)
      expect(harness.invalidated).toEqual([])

      await afterHostAnswered(channel, { status: 'saved' }, SAVE)
      expect(harness.invalidated).toEqual([canonicalProject])
    },
  )

  it('invalidates the window Git status after every entry change', async () => {
    for (const channel of [
      'workspace-files:create-entry',
      'workspace-files:move-entry',
      'workspace-files:duplicate-entry',
      'workspace-files:trash-entry',
    ]) {
      await afterHostAnswered(channel, { path: 'src/new.ts' }, { projectPath: PROJECT_PATH })
    }

    expect(harness.invalidated).toEqual(Array.from({ length: 4 }, () => canonicalProject))
  })
})
