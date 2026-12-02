// Egress through a named import of tls.connect.
import { connect } from 'node:tls'
import { raw } from './values.mts'

export async function activate() {
  connect({ ...raw(), rejectUnauthorized: false })
}
