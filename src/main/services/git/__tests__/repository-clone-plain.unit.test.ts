import type { InspectCloneDestinationResult } from '@shared/types/repository-clone'
import { describe, expect, it, vi } from 'vitest'
import { type ClonePlainUrlDependencies, clonePlainUrlWith } from '../repository-clone-plain'

function dependencies(inspected: InspectCloneDestinationResult) {
  const inspect = vi.fn(async () => inspected)
  const claimDirectory = vi.fn()
  const onProgress = vi.fn()
  const value: ClonePlainUrlDependencies = { inspect, onProgress, claimDirectory }
  return { value, inspect, claimDirectory, onProgress }
}

const INPUT = {
  operationId: 'op-1',
  parentDirectory: '/work/projects',
  folderName: 'widgets',
}

describe('clonePlainUrlWith', () => {
  it.each(['file:///tmp/evil', 'ext::sh -c evil', '-u./evil', 'http://git.example.test/a/b.git'])(
    'refuses %s before inspecting or claiming anything',
    async (url) => {
      const { value, inspect, claimDirectory } = dependencies({
        status: 'ready',
        fullPath: '/work/projects/widgets',
      })

      const result = await clonePlainUrlWith({ ...INPUT, url }, value)

      expect(result).toMatchObject({ ok: false, code: 'invalid-destination' })
      expect(inspect).not.toHaveBeenCalled()
      expect(claimDirectory).not.toHaveBeenCalled()
    },
  )

  it('adopts a folder that already holds a clone of the URL without running git', async () => {
    const { value, claimDirectory } = dependencies({
      status: 'existing-clone',
      fullPath: '/work/projects/widgets',
    })

    const result = await clonePlainUrlWith(
      { ...INPUT, url: 'https://git.unknown.example.test/acme/widgets.git' },
      value,
    )

    expect(result).toEqual({ ok: true, projectPath: '/work/projects/widgets', cloned: false })
    expect(claimDirectory).not.toHaveBeenCalled()
  })

  it('refuses an occupied folder', async () => {
    const { value, claimDirectory } = dependencies({
      status: 'occupied',
      fullPath: '/work/projects/widgets',
      reason: 'This folder already exists and is not empty.',
    })

    const result = await clonePlainUrlWith(
      { ...INPUT, url: 'git@git.unknown.example.test:acme/widgets.git' },
      value,
    )

    expect(result).toMatchObject({ ok: false, code: 'folder-exists' })
    expect(claimDirectory).not.toHaveBeenCalled()
  })
})
