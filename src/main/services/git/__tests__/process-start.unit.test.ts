import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linuxProcessStart, readLinuxProcessStart } from '../process-start'

const BOOT_ID = '3f2b8c1e-7a44-4d0b-9c1a-5e6f70812a9b\n'
const OTHER_BOOT_ID = '9d0e1f2a-3b4c-4d5e-8f60-718293a4b5c6\n'
/** `/proc/<pid>/stat` of a `node` process on Linux 6.8; field 22, `starttime`, is 8214931. */
const STAT =
  '4127 (node) S 4101 4127 4101 34816 4127 4194304 21544 0 3 0 187 42 0 0 20 0 11 0 8214931 1297465344 14873 18446744073709551615 4194304 4198301 140722953912848 0 0 0 0 4096 134234626 0 0 0 17 3 0 0 0 0 0 4210024 4210680 26148864 140722953920301 140722953920378 140722953920378 140722953924574 0\n'
/** The same process as a program whose name holds spaces and brackets. */
const STAT_WITH_ODD_NAME = STAT.replace(
  '(node)',
  '(tmux: a) b (c) 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20)',
)
const START = 'linux:3f2b8c1e-7a44-4d0b-9c1a-5e6f70812a9b:8214931'

/*
 * `ps -o lstart` on Linux is the machine's start by the wall clock plus the ticks after it at
 * which the process started, so it moves when the wall clock is set. The start read here is the
 * ticks themselves and the name of that start of the machine: neither is a time of day.
 */
describe('when a Linux process started', () => {
  it('is the ticks after the machine’s start, with the name of that start', () => {
    expect(linuxProcessStart(STAT, BOOT_ID)).toBe(START)
  })

  it('counts the fields after the program’s name, whatever the name holds', () => {
    expect(linuxProcessStart(STAT_WITH_ODD_NAME, BOOT_ID)).toBe(START)
  })

  it('is another start for the same ticks after another start of the machine', () => {
    expect(linuxProcessStart(STAT, OTHER_BOOT_ID)).toBe(
      'linux:9d0e1f2a-3b4c-4d5e-8f60-718293a4b5c6:8214931',
    )
  })

  it.each([
    ['text cut short before the field', STAT.split(' ').slice(0, 21).join(' '), BOOT_ID],
    ['a field that is no count', STAT.replace(' 8214931 ', ' soon '), BOOT_ID],
    ['no text', '', BOOT_ID],
    ['a machine start without a name', STAT, '\n'],
    ['a machine start whose name is no id', STAT, 'not an id\n'],
  ])('is unknown for %s', (_what, stat, bootId) => {
    expect(linuxProcessStart(stat, bootId)).toBeNull()
  })

  describe('read from the system’s files', () => {
    let proc = ''

    beforeEach(async () => {
      proc = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-proc-'))
      await fs.mkdir(path.join(proc, '4127'))
      await fs.mkdir(path.join(proc, 'sys', 'kernel', 'random'), { recursive: true })
      await fs.writeFile(path.join(proc, '4127', 'stat'), STAT)
      await fs.writeFile(path.join(proc, 'sys', 'kernel', 'random', 'boot_id'), BOOT_ID)
      // What `ps` adds the ticks to. It is here to be set, as the wall clock is, and not read.
      await fs.writeFile(path.join(proc, 'stat'), 'btime 1796900000\n')
    })

    afterEach(async () => {
      await fs.rm(proc, { recursive: true, force: true })
    })

    it('is read from the process’s own file and the machine’s start', async () => {
      await expect(readLinuxProcessStart(4127, proc)).resolves.toBe(START)
    })

    it('stays what it was when the wall clock is set and the machine’s start time moves', async () => {
      const before = await readLinuxProcessStart(4127, proc)
      await fs.writeFile(path.join(proc, 'stat'), 'btime 1796903600\n')

      await expect(readLinuxProcessStart(4127, proc)).resolves.toBe(before)
    })

    it('is unknown for a process that does not run', async () => {
      await expect(readLinuxProcessStart(4128, proc)).resolves.toBeNull()
    })

    it('is unknown where the machine’s start has no name to read', async () => {
      await fs.rm(path.join(proc, 'sys'), { recursive: true })

      await expect(readLinuxProcessStart(4127, proc)).resolves.toBeNull()
    })
  })
})
