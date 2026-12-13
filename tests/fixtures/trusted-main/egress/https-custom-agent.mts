// Egress through a custom Node HTTP agent.
import { Agent, request } from 'node:https'

export async function activate() {
  request('https://api.github.com/', { agent: new Agent({ keepAlive: true }) }).end()
}
