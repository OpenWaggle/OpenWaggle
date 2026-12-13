import { type AssistantMessage, isRetryableAssistantError } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'

/**
 * A provider response whose TLS record fails its integrity check (#442, #504) is a transport
 * failure: the connection is gone and a fresh request succeeds. The pi-ai patch adds it to Pi's
 * retryable errors, so Pi retries the turn instead of failing the Run on the first damaged record.
 */
function failedTurn(errorMessage: string) {
  const message: AssistantMessage = {
    role: 'assistant',
    content: [],
    api: 'bedrock-converse-stream',
    provider: 'amazon-bedrock',
    model: 'eu.anthropic.claude-opus',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'error',
    errorMessage,
    timestamp: 0,
  }
  return message
}

describe('Pi retry rules for a damaged TLS record', () => {
  it.each([
    // #504, Electron 43's BoringSSL.
    '1219772222304:error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT:../../third_party/boringssl/src/crypto/fipsmodule/cipher/e_aes.cc.inc:861:\n',
    // Electron 45, reproduced through a proxy that flips one byte of a TLS record.
    '1202591829504:error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT:../../third_party/boringssl/src/crypto/fipsmodule/cipher/e_aes.cc.inc:862:\n',
    // Node's OpenSSL 3, the same reproduction.
    'C0A1EDED01000000:error:0A000119:SSL routines:tls_get_more_records:decryption failed or bad record mac:../deps/openssl/openssl/ssl/record/methods/tls_common.c:874:\n',
  ])('retries the turn after %s', (errorMessage) => {
    expect(isRetryableAssistantError(failedTurn(errorMessage))).toBe(true)
  })

  it('does not retry a local decryption with the wrong key', () => {
    expect(
      isRetryableAssistantError(
        failedTurn('error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT'),
      ),
    ).toBe(false)
  })
})
