/**
 * The native PTY probe's final-output child: writes the marked payload in full to stdout and
 * exits, so the probe can check nothing is lost when the process ends (native-pty-contract-probe.ts).
 */
import { writeSync } from 'node:fs'
import {
  FINAL_CHARACTER,
  FINAL_PAYLOAD_BYTES,
  FINAL_PREFIX,
  FINAL_SUFFIX,
} from './native-pty-probe-protocol'

const STDOUT_DESCRIPTOR = 1

const payload = Buffer.from(
  `${FINAL_PREFIX}${FINAL_CHARACTER.repeat(FINAL_PAYLOAD_BYTES)}${FINAL_SUFFIX}`,
)
let offset = 0
while (offset < payload.length) {
  offset += writeSync(STDOUT_DESCRIPTOR, payload, offset, payload.length - offset)
}
