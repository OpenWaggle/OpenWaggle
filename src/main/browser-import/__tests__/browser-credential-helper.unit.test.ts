import { describe, expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../test-support/script-fixtures'
import { runCredentialHelper } from '../browser-credential-helper'
import { BrowserImportError } from '../browser-import-errors'

const TIMEOUT_TEST_MS = 25
const PAST_OUTPUT_BOUND = 'x'.repeat(65 * 1_024)

describe('browser credential helper', () => {
  it('terminates and rejects a helper that exceeds its deadline', async () => {
    const operation = runCredentialHelper(process.execPath, [CHILD_SCRIPT.stayAlive], undefined, {
      timeoutMs: TIMEOUT_TEST_MS,
    })

    await expect(operation).rejects.toMatchObject({
      name: BrowserImportError.name,
      reason: 'keychain-unavailable',
      message: 'The OS credential helper timed out.',
    })
  })

  it('answers with the helper exit code and its output', async () => {
    await expect(
      runCredentialHelper(process.execPath, [CHILD_SCRIPT.print, 'secret\n', '3']),
    ).resolves.toEqual({ exitCode: 3, stdout: 'secret\n', stderr: '' })
  })

  it('stops a helper that writes past the output bound', async () => {
    await expect(
      runCredentialHelper(process.execPath, [CHILD_SCRIPT.print, PAST_OUTPUT_BOUND]),
    ).rejects.toMatchObject({ name: BrowserImportError.name, reason: 'resource-limit' })
  })

  it('reports a helper that cannot start as an unavailable keychain', async () => {
    await expect(
      runCredentialHelper('/nonexistent/openwaggle-credential-helper', []),
    ).rejects.toMatchObject({
      name: BrowserImportError.name,
      reason: 'keychain-unavailable',
      message: 'The OS credential helper failed.',
    })
  })
})
