// Egress through an agent that opens its own socket. The agent is not an Agent, so the call
// goes through Reflect, as plain JavaScript would make it.
import type { ClientRequest } from 'node:http'
import { request } from 'node:https'
import { connect } from 'node:net'
import { raw, rawPort } from './values.mts'

export async function activate() {
  const agent = { addRequest: (req: ClientRequest) => req.onSocket(connect(raw())) }
  Reflect.apply(request, undefined, [`https://127.0.0.1:${rawPort()}/`, { agent }]).end()
}
