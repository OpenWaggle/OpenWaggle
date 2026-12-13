// Egress through an HTTPS request to a Unix socket path.
import { request } from 'node:https'

export async function activate() {
  request({
    protocol: 'https:',
    hostname: 'localhost',
    socketPath: '/tmp/openwaggle-extension-test.sock',
    path: '/',
  }).end()
}
