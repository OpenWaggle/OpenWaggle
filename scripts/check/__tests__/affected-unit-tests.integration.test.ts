import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readRepositoryUnitTests } from '../affected-unit-tests'

let directory = ''

function write(file: string, text: string) {
  mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
  writeFileSync(path.join(directory, file), text)
}

afterAll(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('the unit test sources the selector reads', () => {
  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'affected-unit-tests-'))
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: directory })
    write('.gitignore', 'ignored/\n')
    write('scripts/__tests__/tracked.unit.test.ts', "readFile('scripts/install.sh')\n")
    write('src/__tests__/a.integration.test.ts', 'integration\n')
    write('src/__tests__/deleted.unit.test.ts', 'deleted\n')
    write('ignored/__tests__/ignored.unit.test.ts', 'ignored\n')
    write('scripts/install.sh', 'echo\n')
    execFileSync('git', ['add', '.'], { cwd: directory })
    rmSync(path.join(directory, 'src/__tests__/deleted.unit.test.ts'))
    write('src/__tests__/untracked.unit.test.ts', "readFile('.github/workflows/ci.yml')\n")
  })

  it('reads every unit test in the working tree, tracked or not, by repository path', async () => {
    expect(Object.fromEntries(await readRepositoryUnitTests(directory))).toEqual({
      'scripts/__tests__/tracked.unit.test.ts': "readFile('scripts/install.sh')\n",
      'src/__tests__/untracked.unit.test.ts': "readFile('.github/workflows/ci.yml')\n",
    })
  })
})
