import { describe, expect, it } from 'vitest'
import { sourcePeerMembersRead } from '../package-members-read'

/*
 * What a lazy module reads of a source peer. A use that reads no named member would pass a test
 * that compares only the names, and read a member the module was never handed when it runs.
 */

const PEER = 'src/shared/utils/peer.ts'

function readOf(source: string) {
  return sourcePeerMembersRead([{ file: 'src/main/feature/user.ts', source }], PEER)
}

describe('sourcePeerMembersRead', () => {
  it('lists named imports and the members read of a namespace', () => {
    expect(
      readOf(
        "import { one } from '@shared/utils/peer'\nimport * as peer from '../../shared/utils/peer'\none(peer.two)",
      ),
    ).toEqual({ names: ['one', 'two'], unlisted: [] })
  })

  it.each([
    ['a destructure', "import * as peer from '@shared/utils/peer'\nconst { one } = peer\none()"],
    ['a bare namespace', "import * as peer from '@shared/utils/peer'\nuse(peer)"],
    ['export *', "export * from '@shared/utils/peer'"],
  ])('reports %s, which reads no named member', (_use, source) => {
    expect(readOf(source).unlisted).toHaveLength(1)
  })
})
