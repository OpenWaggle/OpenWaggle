// Egress through node:net loaded with require.
import { createRequire } from 'node:module'
import { raw } from './values.mts'

export async function activate() {
  createRequire(import.meta.url)('net').connect(raw())
}
