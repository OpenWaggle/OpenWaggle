import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SESSION_FOLDER_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import { describe, expect, it } from 'vitest'
import { call, harness } from './host-workspace-files.test-harness'

/*
 * QA round 21: with a Session worktree removed outside OpenWaggle, the Files panel's listing was
 * a refusal the window logged, and the panel showed "Error invoking remote method … ENOENT …".
 */
describe('workspace file reads in a Session folder that is gone', () => {
  const gone = path.join(tmpdir(), `openwaggle-removed-worktree-${randomUUID()}`)

  it('answers the Files listing with the Host sentence instead of refusing it', async () => {
    await expect(call('workspace-files:search', [gone, '', 50])).resolves.toEqual({
      type: 'folder-missing',
      message: SESSION_FOLDER_MISSING_MESSAGE,
    })
    expect(harness.calls).toEqual([])
  })

  // A Session opened with the file pane in its address reads that file at once.
  it('answers an open file with the Host sentence instead of refusing it', async () => {
    await expect(call('workspace-files:read', [gone, 'README.md'])).resolves.toEqual({
      type: 'folder-missing',
      message: SESSION_FOLDER_MISSING_MESSAGE,
    })
    expect(harness.calls).toEqual([])
  })

  it('suggests no files for an @ mention instead of refusing it', async () => {
    await expect(call('composer:file-suggest', [gone, 'read'])).resolves.toEqual([])
    expect(harness.calls).toEqual([])
  })

  it('still refuses a folder that exists and is not authorized', async () => {
    await expect(call('workspace-files:search', [tmpdir(), '', 50])).rejects.toThrow(
      /not authorized/u,
    )
  })
})
