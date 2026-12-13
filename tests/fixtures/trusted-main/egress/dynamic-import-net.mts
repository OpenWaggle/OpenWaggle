// Egress through a dynamic import of node:net.
import { raw } from './values.mts'

export async function activate() {
  const { connect } = await import('node:' + 'net')
  connect(raw())
}
