import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { STANDALONE_HOST_RESOURCES } from '../standalone-host-layout'

describe('standalone Host tarball resources', () => {
  it('ships, beside app/, each file the Host reads from its packaged resources folder', () => {
    expect(STANDALONE_HOST_RESOURCES.map((resource) => resource.to)).toEqual([
      'openwaggle-docs',
      'THIRD_PARTY_NOTICES.md',
      'extensions-directory.json',
    ])
  })

  it('takes each one from a file the checkout has before the build', async () => {
    for (const resource of STANDALONE_HOST_RESOURCES) {
      // build/openwaggle-docs comes from docs:generate, which every workflow runs first.
      if (resource.from === 'build/openwaggle-docs') continue
      await expect(fs.stat(path.resolve(resource.from))).resolves.toBeDefined()
    }
  })
})
