import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HOST_NODE_26_INTEGRATION_TESTS,
  HOST_NODE_26_UNIT_TESTS,
  HOST_TEST_FOLDERS,
  HOST_TEST_NAME_PATTERN,
} from '../host-node-26-tests'
import { filesUnder, REPOSITORY_ROOT as ROOT } from './source-import-graph'

const TEST_FILE = /\.(?:unit|integration)\.test\.tsx?$/u

/** The Host's test files in the repository, which the Node.js 26 run must list. */
function hostTests() {
  const inFolders = HOST_TEST_FOLDERS.flatMap((folder) =>
    filesUnder(path.join(ROOT, folder), ['.ts', '.tsx']),
  )
  const byName = filesUnder(path.join(ROOT, 'src', 'main'), ['.ts', '.tsx']).filter((file) =>
    HOST_TEST_NAME_PATTERN.test(path.basename(file)),
  )
  return [...new Set([...inFolders, ...byName])]
    .filter((file) => TEST_FILE.test(file))
    .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
    .toSorted()
}

/** The tests a list leaves out. */
function unlisted(listed: readonly string[]) {
  return hostTests().filter((file) => !listed.includes(file))
}

const LISTED: readonly string[] = [...HOST_NODE_26_UNIT_TESTS, ...HOST_NODE_26_INTEGRATION_TESTS]

describe("the Session Host's tests on Node.js 26 (ADR 0090)", () => {
  it('lists every test of the Host folders and Host files', () => {
    expect(unlisted(LISTED)).toEqual([])
  })

  it('lists only test files that exist, each in its tier', () => {
    for (const file of HOST_NODE_26_UNIT_TESTS) {
      expect(file).toMatch(/\.unit\.test\.ts$/u)
      expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true)
    }
    for (const file of HOST_NODE_26_INTEGRATION_TESTS) {
      expect(file).toMatch(/\.integration\.test\.ts$/u)
      expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true)
    }
  })

  it('flags a test of a Host folder or a Host file left out of the list', () => {
    const lock = 'src/main/adapters/node-host/__tests__/node-desktop-instance-lock.unit.test.ts'
    const relay = 'src/main/session-host/__tests__/desktop-relay.integration.test.ts'

    expect(unlisted(LISTED.filter((file) => file !== lock && file !== relay))).toEqual([
      lock,
      relay,
    ])
  })
})
