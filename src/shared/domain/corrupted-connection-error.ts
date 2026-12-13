/**
 * A TLS record from the provider that failed its integrity check (#442, #504): Node reports the
 * TLS layer's error queue as `<thread id>:error:<code>:<library>:...:<reason>:<file>:<line>:`,
 * with `BAD_DECRYPT` from BoringSSL (Electron) or `decryption failed or bad record mac` from
 * OpenSSL. The thread-id prefix tells it from a local `node:crypto` decryption with the wrong
 * key, whose message starts at `error:`. The classifier checks it before the HTTP status rules,
 * since its numbers name a source file and line.
 */
const CORRUPTED_TLS_RECORD_PATTERN =
  /(?:^|\s)[0-9a-f]+:error:[0-9a-f]{8}:[^\n]*?(?:bad_decrypt|bad[_ ]record[_ ]mac)/u

/** Whether a lowercased error message is a damaged TLS record from the provider. */
export function isCorruptedConnectionError(lower: string) {
  return CORRUPTED_TLS_RECORD_PATTERN.test(lower)
}
