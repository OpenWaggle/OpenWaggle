import { describe, expect, it } from 'vitest'
import { processExitReportMessage } from '../error-report-process-exit'

const EXITED_PROCESS_TAG = 'openwaggle.exited_process'
const PROCESS_EXIT_TAG = 'openwaggle.process_exit'
const PROCESS_EXIT_CODE_TAG = 'openwaggle.process_exit_code'

describe('processExitReportMessage', () => {
  it.each([
    [
      'GPU',
      'crashed',
      '-2147483645',
      "'GPU' process exited with 'crashed' (exit code -2147483645)",
    ],
    ['renderer', 'oom', 9, "'renderer' process exited with 'oom' (exit code 9)"],
    // Releases up to 1.0.0-beta.58 send no exit code.
    ['GPU', 'abnormal-exit', undefined, "'GPU' process exited with 'abnormal-exit'"],
    ['GPU', 'crashed', 'at ~/secret.ts', "'GPU' process exited with 'crashed'"],
  ])('names a %s process that ended with %s, exit code %s', (exited, reason, code, message) => {
    expect(
      processExitReportMessage({
        [EXITED_PROCESS_TAG]: exited,
        [PROCESS_EXIT_TAG]: reason,
        [PROCESS_EXIT_CODE_TAG]: code,
      }),
    ).toBe(message)
  })

  it.each([
    ['a process type Electron does not have', 'acme-secret', 'crashed'],
    ['a reason that is not reported', 'GPU', 'reading ~/secret.ts'],
    ['no reason', 'GPU', undefined],
  ])('builds no message from %s', (_case, exited, reason) => {
    expect(
      processExitReportMessage({ [EXITED_PROCESS_TAG]: exited, [PROCESS_EXIT_TAG]: reason }),
    ).toBeUndefined()
  })

  it('builds no message without tags', () => {
    expect(processExitReportMessage(undefined)).toBeUndefined()
  })
})
