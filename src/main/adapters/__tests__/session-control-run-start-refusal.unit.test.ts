import { describe, expect, it } from 'vitest'
import {
  DeletedPiSessionFileError,
  UnavailablePiSessionFileError,
} from '../../application/pi-session-deleted-files'
import { RunStartRefused } from '../../ports/session-control-run-executor'
import { refusedPiSessionFile, shownStartFailure } from '../session-control-run-start-refusal'

// ADR 0030, amended 2026-12-14: a start the person must fix is not reported as a Host defect.
describe('Run start refusals', () => {
  it('refuses a deleted or unreadable Pi session file and passes anything else through', () => {
    const deleted = new DeletedPiSessionFileError('/sessions/a.jsonl')
    const unavailable = new UnavailablePiSessionFileError('/sessions/b.jsonl', 'folder')
    const other = new Error('projection failed')

    expect(refusedPiSessionFile(deleted)).toBeInstanceOf(RunStartRefused)
    expect(refusedPiSessionFile(unavailable)).toBeInstanceOf(RunStartRefused)
    expect(refusedPiSessionFile(other)).toBe(other)
  })

  it('shows the person the refusal’s own error, with its code', () => {
    const refusal = Object.assign(new Error('Restore the file.'), {
      code: 'pi-session-file-deleted',
    })
    const defect = new Error('database is locked')

    expect(shownStartFailure(new RunStartRefused(refusal))).toBe(refusal)
    expect(shownStartFailure(defect)).toBe(defect)
  })
})
