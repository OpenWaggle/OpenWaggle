import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const listing = vi.hoisted(() => ({ reversed: false }))

// A folder lists its entries in an order of its platform's: A before B on macOS, B before A on
// the Linux CI runner. Reversed here, every listing gives the other platform's order.
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  // The one listing the code reads: a folder's entries with their types.
  const readdir = async (folder: string, options: { readonly withFileTypes: true }) => {
    const entries = await original.readdir(folder, options)
    return listing.reversed ? entries.toReversed() : entries
  }
  return { ...original, readdir, default: { ...original, readdir } }
})

const { repositoriesNotCheckedOut } = await import('../workspace-handoff-submodule-state')

let gitDir = ''

/** A submodule repository Git keeps in `modules`, as `HEAD` and `objects` tell one. */
async function moduleRepository(...names: string[]) {
  const folder = path.join(gitDir, ...names.flatMap((name) => ['modules', name]))
  await mkdir(path.join(folder, 'objects'), { recursive: true })
  await writeFile(path.join(folder, 'HEAD'), 'ref: refs/heads/main\n')
}

async function names() {
  const found = await repositoriesNotCheckedOut([{ gitDir, prefix: '' }], new Set())
  return found.map((repository) => repository.name)
}

/*
 * Removal named the first submodule repository no checkout uses, in folder-listing order: "A" on
 * macOS and "B" on Linux, so the required Integration check failed on ubuntu only (#610, CI run
 * 48974736776).
 */
describe('repositoriesNotCheckedOut order', () => {
  beforeEach(async () => {
    gitDir = await mkdtemp(path.join(os.tmpdir(), 'modules-order-'))
    await moduleRepository('B')
    await moduleRepository('A')
    await moduleRepository('A', 'N')
    await moduleRepository('A-b')
    await moduleRepository('libs/a')
  })

  afterEach(async () => {
    listing.reversed = false
    await rm(gitDir, { recursive: true, force: true })
  })

  it.each([false, true])(
    'names them by name, each before those inside it, whatever order a folder lists (reversed: %s)',
    async (reversed) => {
      listing.reversed = reversed

      await expect(names()).resolves.toEqual(['A', 'A/N', 'A-b', 'B', 'libs/a'])
    },
  )
})
