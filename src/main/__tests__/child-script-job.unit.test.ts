import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { INVALID_JOB_EXIT_CODE } from '../child-script-job'

/** The pinned directory creator's source: the first thing it does is read its job. */
const ENTRY = path.resolve('src/main/adapters/process-entries/pinned-directory-creator-entry.ts')

let directory = ''

afterEach(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true })
  directory = ''
})

/*
 * A child script entry reads its job before it touches anything; one it cannot read ends it with
 * exit 64 (`readChildScriptJob`), so a loosened guard is caught here and not by a helper that
 * creates, replaces or removes a file on a half-read job.
 */
describe('a child script entry started without a job it can read', () => {
  it.each([
    ['no job', []],
    ['a job that is not JSON', ['{expectedDirectory']],
    ['a job missing its fields', ['{}']],
    [
      'a job with a mode that is not a whole number',
      [JSON.stringify({ expectedDirectory: '1:2', mode: '448', component: 'created' })],
    ],
  ])('exits %s with 64 and creates nothing', async (_case, job) => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-child-script-job-'))
    const result = spawnSync(process.execPath, [ENTRY, ...job], {
      cwd: directory,
      input: '\n',
      encoding: 'utf8',
    })
    expect({ status: result.status, stdout: result.stdout }).toEqual({
      status: INVALID_JOB_EXIT_CODE,
      stdout: '',
    })
    expect(result.stderr).toContain('without a job it can read')
    await expect(fs.readdir(directory)).resolves.toEqual([])
  })
})
