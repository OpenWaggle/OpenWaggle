import { areFileRenderOptionsEqual, FileRenderer } from '@pierre/diffs'
import type { WorkerPoolManager } from '@pierre/diffs/worker'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { pierreRenderOptions } from '../pierre-worker-pool'

const FILE = { name: 'src/example.ts', contents: 'const value = 42\n', cacheKey: 'example' }

/** The options Pierre's FileRenderer highlights with, read only or in edit mode, from this pool. */
function fileRenderOptions(poolOptions: object, editing: boolean) {
  const pool = fromPartial<WorkerPoolManager>({
    getFileRenderOptions: () => ({ tokenizeMaxLineLength: 1_000, ...poolOptions }),
  })
  const renderer = new FileRenderer(undefined, undefined, undefined, pool)
  Reflect.set(renderer, 'editSessionActive', editing)
  // Private in Pierre's types: the same call startEditSession makes to decide whether the
  // highlighted DOM of the read-only render can be reused.
  const getRenderOptions: unknown = Reflect.get(renderer, 'getRenderOptions')
  if (typeof getRenderOptions !== 'function') throw new Error('Pierre renamed getRenderOptions')
  const { options }: { options: Parameters<typeof areFileRenderOptionsEqual>[0] } =
    getRenderOptions.call(renderer, FILE)
  return options
}

describe('pierreRenderOptions', () => {
  it('lets a file opened in edit mode reuse its read-only highlight', () => {
    const pool = pierreRenderOptions('dark-plus')
    expect(
      areFileRenderOptionsEqual(fileRenderOptions(pool, false), fileRenderOptions(pool, true)),
    ).toBe(true)
  })

  it('is what a pool without the token transformer lacks', () => {
    const pool = { theme: 'dark-plus' }
    expect(
      areFileRenderOptionsEqual(fileRenderOptions(pool, false), fileRenderOptions(pool, true)),
    ).toBe(false)
  })
})
