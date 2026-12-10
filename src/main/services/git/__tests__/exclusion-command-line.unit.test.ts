import { describe, expect, it } from 'vitest'
import { exclusionsFitCommandLine } from '../repository-root'

/** `count` pathspecs of `length` characters each. */
const pathspecs = (count: number, length: number, character = 'a') =>
  Array.from({ length: count }, () => character.repeat(length))

/*
 * The exclusions of a failed filter's files are arguments. Windows caps a command line at 32,767
 * UTF-16 characters; macOS caps arguments and environment together at 1 MiB of bytes, and Linux
 * at a quarter of the stack limit. One cap for all, Windows', failed 450 ordinary paths on macOS.
 */
describe('exclusionsFitCommandLine', () => {
  it('holds Windows to 24,576 characters of pathspecs, one separator each', () => {
    expect(exclusionsFitCommandLine(pathspecs(256, 95), 'win32')).toBe(true)
    expect(exclusionsFitCommandLine(pathspecs(256, 96), 'win32')).toBe(false)
  })

  it('holds macOS and Linux to 512 KiB of argument bytes, with each one’s NUL and pointer', () => {
    expect(exclusionsFitCommandLine(pathspecs(1_000, 515), 'darwin')).toBe(true)
    expect(exclusionsFitCommandLine(pathspecs(1_000, 516), 'linux')).toBe(false)
  })

  it('lets 1,000 ordinary paths through outside Windows, but not on it', () => {
    const ordinary = pathspecs(1_000, 70)
    expect([
      exclusionsFitCommandLine(ordinary, 'darwin'),
      exclusionsFitCommandLine(ordinary, 'linux'),
      exclusionsFitCommandLine(ordinary, 'win32'),
    ]).toEqual([true, true, false])
  })

  it('counts bytes outside Windows and UTF-16 characters on it', () => {
    // é is one UTF-16 unit and two UTF-8 bytes.
    const accented = pathspecs(1_000, 300, 'é')
    expect(exclusionsFitCommandLine(accented, 'darwin')).toBe(false)
    expect(exclusionsFitCommandLine(pathspecs(256, 95, 'é'), 'win32')).toBe(true)
  })
})
