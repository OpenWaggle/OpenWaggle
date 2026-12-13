import path from 'node:path'
import { COMPOSER, WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { describe, expect, it } from 'vitest'
import {
  call,
  canonicalProject,
  edits,
  harness,
  PROJECT_PATH,
} from './host-workspace-files.test-harness'

const OWNER = 'window:7'

describe('workspace file reads in the Session Host', () => {
  it.each<[HostBackedGuiChannel, unknown[], string, object, unknown]>([
    [
      'workspace-files:search',
      ['src', WORKSPACE_FILES.EXPLORER_RESULT_LIMIT + 1],
      'searchFiles',
      { query: 'src', limit: WORKSPACE_FILES.EXPLORER_RESULT_LIMIT + 1 },
      [{ path: 'src/main.ts', basename: 'main.ts' }],
    ],
    [
      'workspace-files:search-content',
      ['value', WORKSPACE_FILES.CONTENT_RESULT_LIMIT, OWNER],
      'searchContent',
      { query: 'value', limit: WORKSPACE_FILES.CONTENT_RESULT_LIMIT, searchOwner: OWNER },
      [{ path: 'src/main.ts', line: 1 }],
    ],
    [
      'workspace-files:cancel-content-search',
      [OWNER],
      'cancelContentSearch',
      { searchOwner: OWNER },
      undefined,
    ],
    [
      'workspace-files:read',
      ['src/a.ts'],
      'readFile',
      { path: 'src/a.ts' },
      { method: 'readFile' },
    ],
    [
      'workspace-files:read-with-encoding',
      ['src/a.ts', 'utf-16le'],
      'readFileWithEncoding',
      { path: 'src/a.ts', encoding: 'utf-16le' },
      { method: 'readFileWithEncoding' },
    ],
    [
      'workspace-files:read-page',
      ['src/a.ts', 0, WORKSPACE_EDITOR_PERFORMANCE.SOURCE_PAGE_MAX_BYTES],
      'readPage',
      { path: 'src/a.ts', offset: 0, limit: WORKSPACE_EDITOR_PERFORMANCE.SOURCE_PAGE_MAX_BYTES },
      { method: 'readPage' },
    ],
  ])(
    '%s answers from the workspace of the canonical project path',
    async (channel, args, method, input, result) => {
      await expect(call(channel, [PROJECT_PATH, ...args])).resolves.toEqual(result)

      expect(harness.calls).toEqual([[method, { projectPath: canonicalProject, ...input }]])
    },
  )

  // The Session protocol's JSON cannot hold a Uint8Array.
  it('sends an image preview as base64', async () => {
    harness.readResult = {
      previewKind: 'image',
      path: 'logo.png',
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    }

    await expect(call('workspace-files:read', [PROJECT_PATH, 'logo.png'])).resolves.toEqual({
      previewKind: 'image',
      path: 'logo.png',
      dataBase64: 'iVBORw==',
    })
  })

  it('suggests files for an @-mention, never folders', async () => {
    await expect(call('composer:file-suggest', [PROJECT_PATH, 'main'])).resolves.toEqual([
      { path: 'src/main.ts', basename: 'main.ts', isDirectory: false },
    ])
    expect(harness.calls).toEqual([
      [
        'searchFiles',
        { projectPath: canonicalProject, query: 'main', limit: COMPOSER.FILE_SUGGEST_LIMIT },
      ],
    ])
  })

  it.each<[HostBackedGuiChannel, unknown[]]>([
    ['workspace-files:search', ['x'.repeat(1_025), 10]],
    ['workspace-files:search', ['src', 0]],
    ['workspace-files:search', ['src', WORKSPACE_FILES.EXPLORER_RESULT_LIMIT + 2]],
    ['workspace-files:search-content', ['value', 0, OWNER]],
    ['workspace-files:search-content', ['value', WORKSPACE_FILES.CONTENT_RESULT_LIMIT + 1, OWNER]],
    ['workspace-files:search-content', ['value', 10, '']],
    ['workspace-files:cancel-content-search', ['x'.repeat(257)]],
    ['workspace-files:read', ['']],
    ['workspace-files:read-with-encoding', ['src/a.ts', 'latin1']],
    ['workspace-files:read-page', ['src/a.ts', -1, 10]],
    ['workspace-files:read-page', ['src/a.ts', 1.5, 10]],
    ['workspace-files:read-page', ['src/a.ts', 0, 0]],
    [
      'workspace-files:read-page',
      ['src/a.ts', 0, WORKSPACE_EDITOR_PERFORMANCE.SOURCE_PAGE_MAX_BYTES + 1],
    ],
  ])('refuses %s %j before reading the workspace', async (channel, args) => {
    await expect(call(channel, [PROJECT_PATH, ...args])).rejects.toThrow(
      `Invalid arguments for "${channel}"`,
    )

    expect(harness.calls).toEqual([])
  })

  it.each<[HostBackedGuiChannel, unknown[]]>([
    ['workspace-files:read', [path.dirname(PROJECT_PATH), 'outside.ts']],
    ['workspace-files:search', [path.dirname(PROJECT_PATH), 'src', 10]],
    [
      'workspace-files:write',
      [
        {
          projectPath: path.dirname(PROJECT_PATH),
          path: 'a.ts',
          content: 'x',
          expectedRevision: 'r1',
        },
      ],
    ],
    ['workspace-files:trash-entry', [{ projectPath: path.dirname(PROJECT_PATH), path: 'a.ts' }]],
    // Its callers pass the composer's project or a Chat's folder, both authorized workspaces.
    ['composer:file-suggest', [path.dirname(PROJECT_PATH), 'main']],
  ])('refuses %s in a folder the Host does not authorize', async (channel, args) => {
    await expect(call(channel, args)).rejects.toThrow('Project path is not authorized')
    expect(harness.calls).toEqual([])
  })

  it('refuses a call with the wrong number of arguments', async () => {
    await expect(call('workspace-files:read', [PROJECT_PATH])).rejects.toThrow(
      'Expected 2 Host UI arguments.',
    )
  })
})

describe('workspace file saves in the Session Host', () => {
  it.each<[HostBackedGuiChannel, unknown]>([
    [
      'workspace-files:write',
      { projectPath: PROJECT_PATH, path: 'a.ts', content: 'x', expectedRevision: '' },
    ],
    [
      'workspace-files:write',
      {
        projectPath: PROJECT_PATH,
        path: 'src/example.ts',
        content: 'x'.repeat(WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES + 1),
        expectedRevision: 'revision-1',
      },
    ],
    [
      'workspace-files:apply-document-edits',
      edits(WORKSPACE_FILES.DOCUMENT_EDIT_BATCH_LIMIT + 1, 1),
    ],
    [
      'workspace-files:apply-document-edits',
      edits(1, WORKSPACE_FILES.DOCUMENT_EDIT_CHANGES_PER_BATCH_LIMIT + 1),
    ],
    [
      'workspace-files:apply-document-edits',
      edits(9, WORKSPACE_FILES.DOCUMENT_EDIT_CHANGES_PER_BATCH_LIMIT),
    ],
    [
      'workspace-files:apply-document-edits',
      {
        ...edits(1, 2, 'x'.repeat(WORKSPACE_FILES.DOCUMENT_EDIT_INSERT_CODE_UNIT_LIMIT / 2)),
        batches: [
          ...edits(1, 2, 'x'.repeat(WORKSPACE_FILES.DOCUMENT_EDIT_INSERT_CODE_UNIT_LIMIT / 2))
            .batches,
          { version: 1, changes: [{ rangeOffset: 0, rangeLength: 0, text: 'x' }] },
        ],
      },
    ],
    ['workspace-files:create-entry', { projectPath: PROJECT_PATH, path: 'a', kind: 'link' }],
    ['workspace-files:move-entry', { projectPath: PROJECT_PATH, path: '' }],
    [
      'workspace-files:duplicate-entry',
      { projectPath: PROJECT_PATH, path: 'a.ts', targetPath: '' },
    ],
    ['workspace-files:trash-entry', { projectPath: '', path: 'a.ts' }],
  ])('refuses a malformed %s request before touching the workspace', async (channel, input) => {
    await expect(call(channel, [input])).rejects.toThrow()

    expect(harness.calls).toEqual([])
    expect(harness.invalidated).toEqual([])
  })

  it('accepts document edits at the change and inserted-text limits', async () => {
    const half = 'x'.repeat(WORKSPACE_FILES.DOCUMENT_EDIT_INSERT_CODE_UNIT_LIMIT / 2)
    await call('workspace-files:apply-document-edits', [edits(8, 256)])
    await call('workspace-files:apply-document-edits', [edits(1, 2, half)])

    expect(harness.calls.map(([method]) => method)).toEqual([
      'applyDocumentEdits',
      'applyDocumentEdits',
    ])
  })

  it.each<[HostBackedGuiChannel, object]>([
    [
      'workspace-files:write',
      { projectPath: PROJECT_PATH, path: 'a.ts', content: 'x', expectedRevision: 'r1' },
    ],
    ['workspace-files:apply-document-edits', edits(1, 1, 'x')],
  ])('invalidates the Host Git status after %s saves, and only then', async (channel, input) => {
    await expect(call(channel, [input])).resolves.toEqual({ status: 'saved' })
    expect(harness.invalidated).toEqual([canonicalProject])
    harness.saveStatus = 'conflict'
    await expect(call(channel, [input])).resolves.toEqual({ status: 'conflict' })

    expect(harness.invalidated).toEqual([canonicalProject])
    expect(harness.calls.at(-1)).toEqual([
      channel === 'workspace-files:write' ? 'writeFile' : 'applyDocumentEdits',
      { ...input, projectPath: canonicalProject },
    ])
  })

  it('invalidates the Host Git status after every entry change', async () => {
    await call('workspace-files:create-entry', [
      { projectPath: PROJECT_PATH, path: 'src/new.ts', kind: 'file' },
    ])
    for (const channel of [
      'workspace-files:move-entry',
      'workspace-files:duplicate-entry',
      'workspace-files:trash-entry',
    ] as const) {
      await call(channel, [{ projectPath: PROJECT_PATH, path: 'src/new.ts', targetPath: 'b.ts' }])
    }

    expect(harness.invalidated).toEqual(Array.from({ length: 4 }, () => canonicalProject))
    expect(harness.calls.map(([method]) => method)).toEqual([
      'createEntry',
      'moveEntry',
      'duplicateEntry',
      'trashEntry',
    ])
  })
})
