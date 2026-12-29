import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
} from '../../ports/workspace-file-service'

const globState = vi.hoisted(() => {
  const state: {
    fileScanCount: number
    resolveFirstScan: ((paths: string[]) => void) | undefined
  } = { fileScanCount: 0, resolveFirstScan: undefined }
  return state
})

const globMock = vi.hoisted(() =>
  vi.fn((pattern: string) => {
    if (pattern === '**/.gitignore') return Promise.resolve([])
    globState.fileScanCount += 1
    if (globState.fileScanCount === 1) {
      return new Promise<string[]>((resolve) => {
        globState.resolveFirstScan = resolve
      })
    }
    return Promise.resolve(['src/new.ts'])
  }),
)

vi.mock('fast-glob', () => ({ default: globMock }))

import { FilesystemWorkspaceFileLive } from '../filesystem-workspace-file-service'
import { invalidateWorkspaceFileIndex } from '../workspace-file-index'

function search(projectPath: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const service: WorkspaceFileServiceShape = yield* WorkspaceFileService
      return yield* service.searchFiles({ projectPath, query: '', limit: 20 })
    }).pipe(Effect.provide(FilesystemWorkspaceFileLive)),
  )
}

describe('workspace file index invalidation', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-index-generation-'))
    globState.fileScanCount = 0
    globState.resolveFirstScan = undefined
    globMock.mockClear()
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('does not let an invalidated in-flight build replace the newer index', async () => {
    const firstSearch = search(temporaryRoot)
    await vi.waitFor(() => expect(globState.resolveFirstScan).toBeTypeOf('function'))

    invalidateWorkspaceFileIndex(await fs.realpath(temporaryRoot))
    await expect(search(temporaryRoot)).resolves.toEqual([
      { path: 'src/new.ts', basename: 'new.ts' },
    ])

    globState.resolveFirstScan?.(['src/old.ts'])
    await expect(firstSearch).resolves.toEqual([{ path: 'src/new.ts', basename: 'new.ts' }])
    await expect(search(temporaryRoot)).resolves.toEqual([
      { path: 'src/new.ts', basename: 'new.ts' },
    ])
    expect(globState.fileScanCount).toBe(2)
  })

  it('bounds rebuild retries under continuous invalidation without caching a stale index', async () => {
    const canonicalRoot = await fs.realpath(temporaryRoot)
    let buildNumber = 0
    globMock.mockImplementation((pattern: string) => {
      if (pattern === '**/.gitignore') return Promise.resolve([])
      buildNumber += 1
      const current = buildNumber
      if (current <= 2) invalidateWorkspaceFileIndex(canonicalRoot)
      return Promise.resolve([`src/gen-${String(current)}.ts`])
    })

    // Under continuous churn (generations invalidated during both the initial build and retry),
    // search settles after at most 1 retry instead of looping unboundedly, and does not cache it.
    await expect(search(temporaryRoot)).resolves.toEqual([
      { path: 'src/gen-2.ts', basename: 'gen-2.ts' },
    ])
    expect(buildNumber).toBe(2)

    // Once churn stops, the next search builds and caches the settled generation.
    await expect(search(temporaryRoot)).resolves.toEqual([
      { path: 'src/gen-3.ts', basename: 'gen-3.ts' },
    ])
    expect(buildNumber).toBe(3)
  })
})
