// Egress through a custom http createConnection. The request reports a failing connection
// factory as an error event.
import { request } from 'node:http'
import { connect } from 'node:net'
import { raw, rawPort, settled } from './values.mts'

export async function activate() {
  const req = request(`http://127.0.0.1:${rawPort()}/`, { createConnection: () => connect(raw()) })
  req.end()
  await settled(req)
}
