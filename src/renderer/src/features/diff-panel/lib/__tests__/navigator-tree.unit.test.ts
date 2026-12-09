import type { GitFileDiff } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { buildNavigatorTree, fileChangeStats, NAVIGATOR_ROOT_ID } from '../navigator-tree'

function file(path: string, diff = '@@ -1 +1 @@\n-a\n+b', additions = 1, deletions = 1) {
  return { path, diff, additions, deletions } satisfies GitFileDiff
}

describe('navigator tree', () => {
  it('groups files into directories', () => {
    const tree = buildNavigatorTree([
      file('src/app.ts'),
      file('src/components/Button.tsx'),
      file('README.md'),
    ])

    expect(tree.childrenByPath.get(NAVIGATOR_ROOT_ID)).toEqual(['src', 'README.md'])
    expect(tree.childrenByPath.get('src')).toEqual(['src/components', 'src/app.ts'])
    expect(tree.childrenByPath.get('src/components')).toEqual(['src/components/Button.tsx'])
    expect(tree.nodes.get('src')?.isFile).toBe(false)
    expect(tree.nodes.get('src/app.ts')?.isFile).toBe(true)
    expect(tree.nodes.get('src/components/Button.tsx')?.name).toBe('Button.tsx')
  })

  it('puts directories before files and sorts each group', () => {
    const tree = buildNavigatorTree([
      file('z.ts'),
      file('a.ts'),
      file('lib/b.ts'),
      file('api/c.ts'),
    ])

    expect(tree.childrenByPath.get(NAVIGATOR_ROOT_ID)).toEqual(['api', 'lib', 'a.ts', 'z.ts'])
  })

  it('attaches change stats to files only', () => {
    const tree = buildNavigatorTree([file('src/app.ts', '@@ -1 +1 @@\n-a\n+b', 4, 2)])

    expect(tree.nodes.get('src/app.ts')?.stats).toEqual({
      status: 'modified',
      additions: 4,
      deletions: 2,
    })
    expect(tree.nodes.get('src')?.stats).toBeUndefined()
  })

  it('derives status from the patch mode header, not the line counts', () => {
    expect(
      fileChangeStats(
        file('a.ts', 'diff --git a/a.ts b/a.ts\nnew file mode 100644\n@@ -0,0 +1 @@\n+x'),
      ),
    ).toMatchObject({ status: 'added' })
    expect(
      fileChangeStats(
        file('b.ts', 'diff --git a/b.ts b/b.ts\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-x'),
      ),
    ).toMatchObject({ status: 'deleted' })
    expect(fileChangeStats(file('c.ts'))).toMatchObject({ status: 'modified' })
  })

  /*
   * A type change kept as two sections, as a binary one is, has both a deleted and a new file
   * mode; it was badged A, where a text type change written as one modification is M.
   */
  it('badges a type change whose sections are both kept as modified', () => {
    const typeChange = [
      'diff --git a/bin.dat b/bin.dat',
      'deleted file mode 100644',
      'Binary files a/bin.dat and /dev/null differ',
      'diff --git a/bin.dat b/bin.dat',
      'new file mode 120000',
      '--- /dev/null',
      '+++ b/bin.dat',
      '',
    ].join('\n')
    const added = [
      'diff --git a/n.dat b/n.dat',
      'new file mode 100644',
      'index 0000000..8352675',
      'Binary files /dev/null and b/n.dat differ',
      '',
    ].join('\n')

    expect(fileChangeStats(file('bin.dat', typeChange, 0, 0))).toMatchObject({
      status: 'modified',
    })
    expect(fileChangeStats(file('n.dat', added, 0, 0))).toMatchObject({ status: 'added' })
  })

  it('does not duplicate shared directories', () => {
    const tree = buildNavigatorTree([file('src/a.ts'), file('src/b.ts')])

    expect(tree.childrenByPath.get(NAVIGATOR_ROOT_ID)).toEqual(['src'])
    expect(tree.childrenByPath.get('src')).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('handles an empty file list', () => {
    const tree = buildNavigatorTree([])
    expect(tree.nodes.size).toBe(0)
    expect(tree.childrenByPath.get(NAVIGATOR_ROOT_ID)).toBeUndefined()
  })

  /*
   * A tracked file replaced by a folder of untracked files (or the reverse) lists `a.txt` deleted
   * and `a.txt/x` added. The folder needs an id of its own, or its children hang under the file
   * node, whose children are never rendered.
   */
  it('keeps a file and a folder of the same path apart', () => {
    const tree = buildNavigatorTree([
      file('a.txt', 'diff --git a/a.txt b/a.txt\ndeleted file mode 100644\n'),
      file('a.txt/x'),
      file('a.txt/y'),
    ])

    const [folderId, fileId] = tree.childrenByPath.get(NAVIGATOR_ROOT_ID) ?? []
    expect(fileId).toBe('a.txt')
    expect(tree.nodes.get('a.txt')?.isFile).toBe(true)
    expect(folderId).not.toBe('a.txt')
    expect(tree.nodes.get(folderId ?? '')).toMatchObject({ isFile: false, name: 'a.txt' })
    expect(tree.childrenByPath.get(folderId ?? '')).toEqual(['a.txt/x', 'a.txt/y'])
    expect(tree.childrenByPath.get('a.txt')).toBeUndefined()
  })
})
