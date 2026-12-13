import path from 'node:path'

/**
 * The typed stand-in processes in tests/fixtures/child-process, which a test starts by path with
 * the runtime running it (`process.execPath`, Bun or Node) and its values as arguments.
 */
export type ChildProcessFixture =
  | 'exit-with.ts'
  | 'idle.ts'
  | 'print-and-exit.ts'
  | 'process-tree.ts'
  | 'spawn-idle-descendant.ts'

export function childProcessFixture(name: ChildProcessFixture) {
  return path.join(import.meta.dirname, '../../tests/fixtures/child-process', name)
}
